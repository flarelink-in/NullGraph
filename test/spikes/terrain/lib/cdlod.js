// The quadtree traversal of docs/terrain-design.md §6.4, as far as S11 needs it: which tiles a camera needs resident
// (every node visited, so that a split node has all four children) and which it draws. Distances are to each node's
// box, with the column's height bounds as the box's vertical extent, all relative to the camera so that no Number is
// formed from a large coordinate (§6.7). S12 adds the adjacency pass and the morph; this file only counts.

/** Ranges per level, finest last: r_K = finest metres, r_(k−1) = 2·r_k (§6.4). */
export function doublingRanges(K, finest) {
    const r = new Array(K + 1);
    r[K] = finest;
    for (let k = K - 1; k >= 0; k--) r[k] = r[k + 1] * 2;
    return r;
}

/** Distance from the origin (the camera) to an axis-aligned box. */
function boxDistance(x0, x1, y0, y1, z0, z1) {
    const dx = x0 > 0 ? x0 : x1 < 0 ? -x1 : 0;
    const dy = y0 > 0 ? y0 : y1 < 0 ? -y1 : 0;
    const dz = z0 > 0 ? z0 : z1 < 0 ? -z1 : 0;
    return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

/**
 * The nodes a camera needs over its (2R + 1)² columns. `cam` is { cx, cz } (bigint column) and { x, y, z } (local
 * metres; y relative to the same vertical origin as the bounds). `bounds(column)` gives [ymin, ymax].
 * Returns visited nodes (resident: every child of a split node) and selected nodes (drawn).
 */
export function traverse(recipe, cam, ranges, bounds, R = 1) {
    const L = recipe.cellSize, K = recipe.finestLevel;
    const visited = [], selected = [];
    for (let dz = -R; dz <= R; dz++) {
        for (let dx = -R; dx <= R; dx++) {
            const column = { x: cam.cx + BigInt(dx), z: cam.cz + BigInt(dz) };
            const [y0, y1] = bounds(column);
            const ox = dx * L - cam.x, oz = dz * L - cam.z, vy0 = y0 - cam.y, vy1 = y1 - cam.y;
            const visit = (level, i, j) => {
                const T = L / (1 << level), x0 = ox + i * T, z0 = oz + j * T;
                const d = boxDistance(x0, x0 + T, vy0, vy1, z0, z0 + T);
                const node = { column, level, i, j, d };
                visited.push(node);
                if (level < K && d < ranges[level + 1]) {
                    visit(level + 1, 2 * i, 2 * j); visit(level + 1, 2 * i + 1, 2 * j);
                    visit(level + 1, 2 * i, 2 * j + 1); visit(level + 1, 2 * i + 1, 2 * j + 1);
                } else {
                    selected.push(node);
                }
            };
            visit(0, 0, 0);
        }
    }
    return { visited, selected };
}

export const nodeKey = n => `${n.column.x},${n.column.z},${n.level},${n.i},${n.j}`;
