//! Terrain softness and grit in world coordinates. No allocator or imports.
#![no_std]
#[panic_handler]
fn panic(_: &core::panic::PanicInfo) -> ! {
    loop {}
}

const CAP: usize = 512 * 512;
static mut CELLS: [u8; CAP * 2] = [0; CAP * 2];

fn hash(i: i32, j: i32) -> f64 {
    let h = (i as u32).wrapping_mul(0x27d4eb2d) ^ (j as u32).wrapping_mul(0x165667b1);
    (h.wrapping_mul(0x9e3779b1) >> 8) as f64 / 16777216.
}
fn floor(x: f64) -> i32 {
    let a = x as i32;
    a - ((a as f64) > x) as i32
}
fn noise(x: f64, z: f64) -> f64 {
    let (i, j) = (floor(x), floor(z));
    let (u, v) = (x - i as f64, z - j as f64);
    let (u, v) = (u * u * (3. - 2. * u), v * v * (3. - 2. * v));
    let (a, b, c, d) = (
        hash(i, j),
        hash(i + 1, j),
        hash(i, j + 1),
        hash(i + 1, j + 1),
    );
    (a + (b - a) * u) * (1. - v) + (c + (d - c) * u) * v
}

// Output consists of two consecutive width*height byte planes.
// The JS host copies both before invoking the kernel again.
#[no_mangle]
pub extern "C" fn terrain(x0: i32, z0: i32, width: usize, height: usize) -> *const u8 {
    if width > 512 || height > 512 {
        return core::ptr::null();
    }
    let dst = core::ptr::addr_of_mut!(CELLS).cast::<u8>();
    for y in 0..height {
        for x in 0..width {
            let (i, j) = (x0 + x as i32, z0 + y as i32);
            let (a, b) = (i as f64, j as f64);
            let r = noise(a / 36. - 5.3, b / 36. + 2.9) * 0.35
                + noise(a / 12., b / 12.) * 0.4
                + noise(a / 4. + 37.1, b / 4. - 11.3) * 0.17
                + hash(i + 7, j - 3) * 0.08;
            let g = noise(a / 3. + 91.7, b / 3. - 43.1) * 0.75 + hash(i - 5, j + 11) * 0.25;
            let k = y * width + x;
            // Both offsets are in [0,2*CAP) given the dimensions above.
            unsafe {
                dst.add(k).write((r * 255. + 0.5) as u8);
                dst.add(k + width * height).write((g * 255. + 0.5) as u8);
            }
        }
    }
    dst
}
