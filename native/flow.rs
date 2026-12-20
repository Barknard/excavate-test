//! Same face solver as Sand.wFlowBlock, in the same order and precision.
//! Sand owns a private, fixed-size memory. No live page is ever transferred.
#![no_std]
#[panic_handler]
fn panic(_: &core::panic::PanicInfo) -> ! {
    core::arch::wasm32::unreachable()
}

const CAP: usize = 768 * 768;
const FILM: f64 = 0.0025;
const DRY: f64 = 1e-5;
const MICRO: f64 = 0.03 / 255.0;

#[repr(C)]
struct Water {
    h: [f32; CAP],
    w: [f32; CAP],
    share: [f32; CAP],
    ux: [f32; CAP],
    uz: [f32; CAP],
    fx: [f32; CAP],
    fz: [f32; CAP],
    rough: [u8; CAP],
    shore: [u8; CAP],
    logs: [u8; CAP],
}
static mut GRID: Water = Water {
    h: [0.; CAP],
    w: [0.; CAP],
    share: [0.; CAP],
    ux: [0.; CAP],
    uz: [0.; CAP],
    fx: [0.; CAP],
    fz: [0.; CAP],
    rough: [0; CAP],
    shore: [0; CAP],
    logs: [0; CAP],
};
#[no_mangle]
pub extern "C" fn base() -> *mut u8 {
    core::ptr::addr_of_mut!(GRID).cast::<u8>()
}
#[no_mangle]
pub extern "C" fn capacity() -> usize {
    CAP
}

struct Forces {
    g: f64,
    cf: f64,
    max: f64,
    lin: f64,
    visc: f64,
    rest: f64,
    fric: f64,
    thin: f64,
    logs: bool,
}

#[inline(always)]
fn bump(w: f64, r: u8, shore: u8) -> f64 {
    if w < 0.02 && shore != 255 {
        r as f64 * (MICRO - w * (MICRO / 0.02))
    } else {
        0.
    }
}
#[inline(always)]
fn face(
    c: &Forces,
    a: &Water,
    k: usize,
    b: usize,
    mut u: f64,
    h: f64,
    w: f64,
    m: f64,
) -> (f32, f32) {
    let w2 = a.w[b] as f64;
    if w <= FILM && w2 <= FILM {
        return (0., 0.);
    }
    let h2 = a.h[b] as f64;
    let s = h + w;
    let t = h2 + w2;
    let bed = if h > h2 { h } else { h2 };
    let mut ds = (s - t) + (m - bump(w2, a.rough[b], a.shore[b]));
    let dg = (if ds > 0. { s } else { t }) - bed;
    if dg < 0.006 {
        let thr = 0.003 * (1. - dg / 0.006) * (0.35 + a.rough[k] as f64 * 0.0051);
        if ds > thr {
            ds -= thr;
        } else if ds < -thr {
            ds += thr;
        } else {
            ds = 0.;
            u *= 0.5;
        }
    }
    if h - h2 > 0.22 && w > 0.01 && s > t {
        ds += 1.5_f64.min(h - h2 - 0.22) * 0.55;
    } else if h2 - h > 0.22 && w2 > 0.01 && t > s {
        ds -= 1.5_f64.min(h2 - h - 0.22) * 0.55;
    }
    u += c.g * ds;
    let d = (if u > 0. { s } else { t }) - bed;
    if d <= FILM {
        return (0., 0.);
    }
    let q = 1. + u * u * (1. / (0.12 * 0.12));
    let z = d + 0.004;
    let drag = if d < 0.006 { c.thin * (0.006 - d) } else { 0. };
    u = u * q * z / ((1. + c.lin + drag) * q * z + c.rest * z + (c.fric * u.abs() + c.visc) * q);
    if u > c.max {
        u = c.max;
    } else if u < -c.max {
        u = -c.max;
    }
    if c.logs {
        u /= 1. + 0.58 * a.logs[k].max(a.logs[b]) as f64;
    }
    (
        u as f32,
        (u * (if d < 0.25 { d } else { 0.25 }) * c.cf) as f32,
    )
}

// Return a mask of rows with transport, or -1 for fully dry. A wet row
// without transport still participates in sediment, soak and evaporation.
#[no_mangle]
pub extern "C" fn flow(
    n: usize,
    x0: usize,
    x1: usize,
    z0: usize,
    z1: usize,
    flags: u32,
    g: f64,
    cf: f64,
    max: f64,
    lin: f64,
    visc: f64,
    rest: f64,
    fric: f64,
    thin: f64,
) -> i32 {
    if n == 0 || n > 768 || x0 >= x1 || x1 > n || z0 >= z1 || z1 > n || z1 - z0 > 16 {
        return -2;
    }
    let end_x = if flags & 1 != 0 && x1 < n { x1 } else { x1 - 1 };
    let end_z = if flags & 2 != 0 && z1 < n { z1 } else { z1 - 1 };
    let c = Forces {
        g,
        cf,
        max,
        lin,
        visc,
        rest,
        fric,
        thin,
        logs: flags & 8 != 0,
    };
    // No callbacks or shared memory. Only one synchronous call can access GRID.
    let a = unsafe { &mut *core::ptr::addr_of_mut!(GRID) };
    let mut wet = flags & 4 == 0;
    let mut rows = 0;
    for j in z0..z1 {
        let mut moved = false;
        for i in x0..x1 {
            let k = j * n + i;
            let w = a.w[k] as f64;
            let right = if i < end_x { a.w[k + 1] as f64 } else { 0. };
            let down = if j < end_z { a.w[k + n] as f64 } else { 0. };
            wet = wet || w >= DRY || right >= DRY || down >= DRY;
            if w <= FILM && right <= FILM && down <= FILM {
                a.ux[k] = 0.;
                a.uz[k] = 0.;
                a.fx[k] = 0.;
                a.fz[k] = 0.;
                a.share[k] = 1.;
                continue;
            }
            let h = a.h[k] as f64;
            let m = bump(w, a.rough[k], a.shore[k]);
            let (u, fx) = if i < end_x {
                face(&c, a, k, k + 1, a.ux[k] as f64, h, w, m)
            } else {
                (0., 0.)
            };
            let (v, fz) = if j < end_z {
                face(&c, a, k, k + n, a.uz[k] as f64, h, w, m)
            } else {
                (0., 0.)
            };
            a.ux[k] = u;
            a.uz[k] = v;
            a.fx[k] = fx;
            a.fz[k] = fz;
            moved = moved || fx != 0. || fz != 0.;
            let mut out = 0.;
            if fx > 0. {
                out += fx as f64;
            }
            if fz > 0. {
                out += fz as f64;
            }
            if i > 0 && a.fx[k - 1] < 0. {
                out -= a.fx[k - 1] as f64;
            }
            if j > 0 && a.fz[k - n] < 0. {
                out -= a.fz[k - n] as f64;
            }
            a.share[k] = if out > w { (w / out) as f32 } else { 1. };
        }
        if moved {
            rows |= 1 << (j - z0);
        }
    }
    if wet {
        rows
    } else {
        -1
    }
}
