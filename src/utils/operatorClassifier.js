/**
 * Classifies a cluster of strokes into an operator using purely geometric heuristics.
 * Returns null if it doesn't confidently match an operator.
 */
export function classifyOperator(cluster) {
  const { strokes, bounds } = cluster;
  const numStrokes = strokes.length;
  const { width, height } = bounds;

  // Tiny dot (.)
  if (numStrokes === 1 && width < 15 && height < 15) {
    return '.';
  }

  // Minus (-)
  // Single stroke, very wide relative to height
  if (numStrokes === 1 && width > height * 2 && height < 40) {
    return '-';
  }

  const getBounds = (points) => {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    points.forEach(p => {
      if(p.x<minX)minX=p.x; if(p.y<minY)minY=p.y;
      if(p.x>maxX)maxX=p.x; if(p.y>maxY)maxY=p.y;
    });
    return {minX, minY, maxX, maxY, w: maxX-minX, h: maxY-minY};
  };

  // Equals (=) or Plus (+) or Multiply (*)
  if (numStrokes === 2) {
    const b1 = getBounds(strokes[0].points);
    const b2 = getBounds(strokes[1].points);
    
    // Check if they are stacked vertically (Equals)
    // Their Y bounds should not overlap much, or one is clearly above the other
    const center1Y = (b1.minY + b1.maxY) / 2;
    const center2Y = (b2.minY + b2.maxY) / 2;
    
    // If they are stacked, they are `=`
    // Plus/Multiply crosses each other, so their Y centers are very close, and they intersect in Y
    const yOverlap = Math.max(0, Math.min(b1.maxY, b2.maxY) - Math.max(b1.minY, b2.minY));
    const minHeight = Math.min(b1.h, b2.h);
    
    if (yOverlap < minHeight * 0.5 && Math.abs(center1Y - center2Y) > minHeight * 0.5) {
      // They are stacked -> =
      return '=';
    }
    
    // They intersect. It's either + or *
    // Plus has one vertical and one horizontal
    const isB1Horizontal = b1.w > b1.h;
    const isB2Horizontal = b2.w > b2.h;
    
    if (isB1Horizontal !== isB2Horizontal) {
      return '+'; // One is wide, one is tall
    } else {
      // Both are roughly square (diagonal lines)
      return '*';
    }
  }

  // Divide (/)
  // Three strokes: one horizontal line, two dots
  if (numStrokes === 3) {
    let wideCount = 0;
    let dotCount = 0;
    
    strokes.forEach(s => {
      const b = getBounds(s.points);
      if (b.w > b.h * 1.5) wideCount++;
      else if (b.w < 25 && b.h < 25) dotCount++;
    });
    
    if (wideCount >= 1 && dotCount >= 2) {
      return '/';
    }
  }

  // Not confidently an operator, probably a digit
  return null;
}
