// Pawprint Board Git geometry and coat palette, based on Pawprint Board f80153c.
export const PAW_COATS = [
    { name: 'ginger', fur: '#e7bd84', marking: '#bc8559', pad: '#d59692', line: '#ad7242' },
    { name: 'tabby', fur: '#b8b3ac', marking: '#837e7b', pad: '#bc8f91', line: '#817970' },
    { name: 'black', fur: '#54515a', marking: '#54515a', pad: '#a38e95', line: '#776b86' },
    { name: 'white', fur: '#f3ece0', marking: '#f3ece0', pad: '#d8aaa9', line: '#a9977f' },
    { name: 'tuxedo', fur: '#58545a', marking: '#ede5d9', pad: '#c5979d', line: '#6b6970' },
    { name: 'calico', fur: '#efe4d1', marking: '#c68e62', pad: '#d59b98', line: '#a97768' }
];
export const LANE_WIDTH = 34;
export const GRAPH_INSET = 29;
export const ARM_WIDTH = 20;
export function layoutHistory(history) {
    const seen = new Set(history.commits.map(({ id }) => id));
    const tipsByCommit = new Map();
    for (const branch of history.branches) {
        const tips = tipsByCommit.get(branch.tip) ?? [];
        tips.push(branch);
        tipsByCommit.set(branch.tip, tips);
    }
    const lanes = [];
    function reserve(id) {
        const occupied = lanes.indexOf(id);
        if (occupied >= 0)
            return occupied;
        const available = lanes.indexOf(undefined);
        const lane = available >= 0 ? available : lanes.length;
        lanes[lane] = id;
        return lane;
    }
    let y = 12;
    const rowsById = new Map();
    for (const commit of history.commits) {
        const lane = reserve(commit.id);
        const tips = (tipsByCommit.get(commit.id) ?? []).map((branch) => {
            const tip = { branch, y: y + 18 };
            y += 36;
            return tip;
        });
        rowsById.set(commit.id, { commit, lane, y: y + 17, tips });
        y += 35;
        lanes[lane] = undefined;
        const firstParent = commit.parents[0];
        if (firstParent && seen.has(firstParent) && !lanes.includes(firstParent)) {
            lanes[lane] = firstParent;
        }
        for (const parent of commit.parents) {
            if (seen.has(parent))
                reserve(parent);
        }
    }
    const rows = [...rowsById.values()];
    const connections = [];
    for (const child of rows) {
        child.commit.parents.forEach((id, index) => {
            const parent = rowsById.get(id);
            if (parent)
                connections.push({ child, parent, firstParent: index === 0 });
        });
    }
    const forks = new Set();
    const firstParentChildren = new Map();
    for (const connection of connections) {
        if (!connection.firstParent)
            continue;
        const children = firstParentChildren.get(connection.parent) ?? [];
        children.push(connection);
        firstParentChildren.set(connection.parent, children);
    }
    // A full-width arm needs an adjacent, clear lane and a real shared parent.
    for (const [parent, children] of firstParentChildren) {
        if (children.length < 2)
            continue;
        for (const side of [-1, 1]) {
            const lane = parent.lane + side;
            const nearest = [...children].reverse().find(({ child }) => child.lane === lane);
            if (!nearest)
                continue;
            const occupied = rows.some((row) => row.lane === lane && row.y > nearest.child.y &&
                (row.tips[0]?.y ?? row.y) - ARM_WIDTH / 2 < parent.y + ARM_WIDTH / 2);
            if (!occupied)
                forks.add(nearest);
        }
    }
    return { rows, rowsById, connections, forks, height: y + 8, width: GRAPH_INSET + lanes.length * LANE_WIDTH };
}
export function traceBranch(tip, commits) {
    const path = new Set();
    let id = tip;
    while (id && !path.has(id) && commits.has(id)) {
        path.add(id);
        id = commits.get(id)?.parents[0];
    }
    return path;
}
/** Keep ref colours through refreshes and spread the first six across the palette. */
export function assignCoats(branches, coats) {
    const used = new Set(branches.map(({ ref }) => coats.get(ref)).filter((coat) => coat !== undefined));
    const ordered = [...branches].sort((a, b) => a.ref < b.ref ? -1 : a.ref > b.ref ? 1 : 0);
    for (const { ref } of ordered) {
        if (coats.has(ref))
            continue;
        let hash = 0;
        for (const letter of ref)
            hash = (Math.imul(hash, 31) + letter.charCodeAt(0)) >>> 0;
        let colour = hash % PAW_COATS.length;
        if (used.size < PAW_COATS.length) {
            while (used.has(colour))
                colour = (colour + 1) % PAW_COATS.length;
        }
        coats.set(ref, colour);
        used.add(colour);
    }
}
