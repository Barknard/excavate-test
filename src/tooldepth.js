// Row 67 (world): how far a tool must rise to be no deeper in the ground than a cut. pts: points flat in the tool's
// own frame (hull.js boxPoints), obj's world matrix up to date. 0: it is no deeper than allow anywhere.
// The machines' own code does the rising (a loader's arms, a dozer's blade), the way they rise over another body.
export function groundLift(sand, obj, pts, allow = 0.25) {
  if (!sand || !pts.length) return 0;
  const W = obj.matrixWorld.elements;
  let need = 0;
  for (let i = 0; i < pts.length; i += 3) {
    const a = pts[i], b = pts[i + 1], c = pts[i + 2];
    const x = W[0] * a + W[4] * b + W[8] * c + W[12], y = W[1] * a + W[5] * b + W[9] * c + W[13], z = W[2] * a + W[6] * b + W[10] * c + W[14];
    const d = sand.heightAt(x, z) - allow - y;
    if (d > need) need = d;
  }
  return need;
}
