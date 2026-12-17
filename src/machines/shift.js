// Row 99 (Eddie, Dec 17: "machines lean and settle as loads and arms move"). Where the weight sits tips the body on
// its springs: a load or a heavy tool ahead of the middle dips the nose, behind it squats the tail, out to one side
// leans it that way, and the load's own weight sinks it a little. The springs (ride.js) carry it there with a
// gentle overshoot, so the body settles as the arm moves or a bucketful lands. How much is each machine's data
// (kit.js HEFT shift); each machine only says where its load and tool sit right now (machine.js heftPose).
//   shiftPose(H, S, full, l, s)  sets H.py, H.pp, H.pr: full = how full (0..1), l = where the weight sits ahead of the
//                                middle (metres, behind is minus), s = out to its left side
//     S.p      nose-down radians per metre ahead for a full load (S.r for side lean, the same when left out)
//     S.tool   the empty tool's own weight as a share of a full load (a bucket, a hoe, a hammer)
//     S.y      metres a full load sinks it; S.max: the most it leans (radians)
export function shiftPose(H, S, full, l, s) {
  if (!S) { H.py = H.pp = H.pr = 0; return; }
  const W = (S.tool || 0) + full;
  let pp = S.p * W * l, pr = -(S.r ?? S.p) * W * s;
  const m = Math.hypot(pp, pr);
  if (S.max && m > S.max) { pp *= S.max / m; pr *= S.max / m; }
  H.py = -(S.y || 0) * full; H.pp = pp; H.pr = pr;
}
