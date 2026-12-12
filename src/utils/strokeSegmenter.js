/**
 * Segments an array of strokes into individual characters (clusters)
 * based on spatial gaps (bounding boxes).
 */
export function segmentStrokes(strokes) {
  if (!strokes || strokes.length === 0) return [];

  // Filter out non-freehand / erasers
  const valid = strokes.filter(s => s.type === 'freehand' && s.tool !== 'point-eraser' && s.tool !== 'area-eraser');
  if (valid.length === 0) return [];

  // 1. Calculate bounding box for each stroke
  const strokeBoxes = valid.map(stroke => {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    stroke.points.forEach(p => {
      if (p.x < minX) minX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.x > maxX) maxX = p.x;
      if (p.y > maxY) maxY = p.y;
    });
    return {
      stroke,
      minX, minY, maxX, maxY,
      centerX: (minX + maxX) / 2,
      centerY: (minY + maxY) / 2,
      width: maxX - minX,
      height: maxY - minY
    };
  });

  // Sort strokes horizontally by their min X so we process left-to-right
  strokeBoxes.sort((a, b) => a.minX - b.minX);

  // 2. Group into characters based on X-overlap or proximity
  const clusters = [];
  let currentCluster = [strokeBoxes[0]];

  for (let i = 1; i < strokeBoxes.length; i++) {
    const box = strokeBoxes[i];
    const prevBoxes = currentCluster;
    
    // Check if this box overlaps with ANY box in the current cluster (X-axis)
    let overlaps = false;
    for (const p of prevBoxes) {
      // gapX is the distance between right edge of p and left edge of box
      // if gapX < 0, they overlap.
      const gapX = box.minX - p.maxX;
      
      // Merge if they overlap or are extremely close (e.g. <= 5px)
      if (gapX <= 5) { 
        overlaps = true;
        break;
      }
    }

    if (overlaps) {
      currentCluster.push(box);
    } else {
      clusters.push(currentCluster);
      currentCluster = [box];
    }
  }
  if (currentCluster.length > 0) {
    clusters.push(currentCluster);
  }

  // 3. Format output
  return clusters.map(cluster => {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    const strokes = cluster.map(c => c.stroke);
    cluster.forEach(b => {
      if (b.minX < minX) minX = b.minX;
      if (b.minY < minY) minY = b.minY;
      if (b.maxX > maxX) maxX = b.maxX;
      if (b.maxY > maxY) maxY = b.maxY;
    });
    return {
      strokes,
      bounds: { minX, minY, maxX, maxY, width: maxX - minX, height: maxY - minY }
    };
  });
}
