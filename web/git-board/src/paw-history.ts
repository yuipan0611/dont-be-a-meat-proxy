import { ARM_WIDTH, assignCoats, GRAPH_INSET, LANE_WIDTH, layoutHistory, PAW_COATS, traceBranch } from './paw-history-layout.ts';
/** Render the approved Pawprint geometry into the existing Hub board's world layer. */
export function renderPawHistory(history, coats, state, notify) {
    assignCoats(history.branches, coats);
    const layout = layoutHistory(history);
    const commits = new Map(history.commits.map((commit) => [commit.id, commit]));
    const branches = new Map<string, any>(history.branches.map((branch) => [branch.ref, branch]));
    const stage = element('div', 'git-stage');
    stage.style.height = layout.height + 'px';
    const branchButtons = new Map();
    const commitButtons = new Map();
    let activeRef = state.ref;
    function coat(branch) {
        return PAW_COATS[coats.get(branch.ref) ?? 0];
    }
    const nearestCoat = new Map();
    for (const branch of history.branches) {
        const tip = layout.rowsById.get(branch.tip)?.tips.find(({ branch: ref }) => ref.ref === branch.ref);
        if (!tip)
            continue;
        let distance = 0;
        for (const id of traceBranch(branch.tip, commits)) {
            const previous = nearestCoat.get(id);
            if (!previous || previous.distance > distance)
                nearestCoat.set(id, { distance, coat: coat(branch), origin: tip.y });
            distance += 1;
        }
    }
    // An older ref on the same arm gets a ref marker to the side. Keep the incoming
    // arm's coat through that shared commit instead of painting over it.
    const lineCoats = new Map();
    const inherited = new Set();
    let hasSideTips = false;
    for (const { commit, lane, tips } of layout.rows) {
        const ownTip = tips[0];
        const incoming = lineCoats.get(commit.id);
        const appearance = incoming ?? (ownTip && { coat: coat(ownTip.branch), origin: ownTip.y }) ?? nearestCoat.get(commit.id);
        hasSideTips ||= tips.length > (incoming ? 0 : 1);
        if (!appearance)
            continue;
        lineCoats.set(commit.id, appearance);
        const parent = layout.rowsById.get(commit.parents[0]);
        if (parent?.lane === lane) {
            inherited.add(parent.commit.id);
            lineCoats.set(parent.commit.id, appearance);
        }
    }
    const graphWidth = layout.width + (hasSideTips ? LANE_WIDTH : 0);
    const width = Math.max(318, graphWidth + 200);
    stage.style.width = width + 'px';
    stage.style.setProperty('--graph-width', graphWidth + 'px');
    const coatsLayer = element('div', 'git-coats');
    stage.append(coatsLayer);
    const forkParents = new Set();
    const entersInLane = new Set();
    const leavesInLane = new Set();
    const joints = new Map();
    const segments = layout.connections.map((connection) => {
        const { child, parent, firstParent } = connection;
        const start = { x: laneX(child.lane), y: child.y };
        const end = { x: laneX(parent.lane), y: parent.y };
        const source = firstParent ? lineCoats.get(child.commit.id) : undefined;
        if (source && (start.x === end.x || layout.forks.has(connection))) {
            const straight = start.x === end.x;
            const node = straight
                ? drawArm(start.x, start.y, end.y, source.coat, source.origin)
                : drawFork(start, end, source.coat, source.origin);
            if (straight) {
                entersInLane.add(parent.commit.id);
                leavesInLane.add(child.commit.id);
            }
            else {
                forkParents.add(parent.commit.id);
            }
            coatsLayer.append(node);
            return { nodes: [node], child: child.commit.id, parent: parent.commit.id, firstParent };
        }
        const colour = source?.coat.line;
        const elbow = { x: end.x, y: start.y + Math.min(22, (end.y - start.y) / 2) };
        const nodes = start.x === end.x
            ? [segment(start, end, colour)]
            : [segment(start, elbow, colour), segment(elbow, end, colour)];
        if (!firstParent)
            nodes.forEach((node) => node.classList.add('merge'));
        stage.append(...nodes);
        return { nodes, child: child.commit.id, parent: parent.commit.id, firstParent };
    });
    // The two edges of a fork touch the parent's side for a full arm-width, even
    // when the parent is the last commit on its visible lane.
    for (const id of forkParents) {
        const row = layout.rowsById.get(id);
        const appearance = lineCoats.get(id);
        if (!row || !appearance)
            continue;
        const arrives = entersInLane.has(id);
        const leaves = leavesInLane.has(id);
        if (arrives && leaves)
            continue;
        const half = ARM_WIDTH / 2;
        const joint = drawArm(laneX(row.lane), row.y - (arrives ? 0 : half), row.y + (leaves ? 0 : half - 1), appearance.coat, appearance.origin);
        joint.classList.add('git-fork-joint');
        coatsLayer.prepend(joint);
        joints.set(id, joint);
    }
    for (const row of layout.rows) {
        const x = laneX(row.lane);
        for (const [index, { branch, y }] of row.tips.entries()) {
            const colour = coat(branch);
            const onArm = index === 0 && !inherited.has(row.commit.id);
            const tipX = onArm ? x : layout.width - 8;
            if (onArm) {
                coatsLayer.append(drawArm(x, y + 11, row.y + 1, colour, y));
            }
            else {
                const ref = segment({ x: tipX - 9, y: y + 8 }, { x, y: row.y }, colour.line);
                ref.classList.add('git-ref-lead');
                stage.append(ref);
            }
            const tip = graphButton(tipX, y, 'git-branch', () => {
                activeRef = activeRef === branch.ref ? undefined : branch.ref;
                selectCommit(row.commit.id);
            });
            tip.setAttribute('aria-label', '追蹤分支 ' + branch.name);
            tip.title = branch.name;
            tip.style.setProperty('--git-line', colour.line);
            const paw = element('span', 'git-paw');
            paw.setAttribute('aria-hidden', 'true');
            paw.classList.toggle('git-paw-side', !onArm);
            setCoat(paw, colour);
            paw.append(element('b', 'git-paw-shape'), element('i'), element('i'), element('i'), element('i'));
            tip.append(paw, element('span', 'git-commit-text', branch.name));
            if (branch.ref === history.headRef)
                tip.append(element('span', 'git-current', '目前分支'));
            stage.append(tip);
            branchButtons.set(branch.ref, tip);
        }
        const { id, subject, parents } = row.commit;
        const commit = graphButton(x, row.y, 'git-commit', () => selectCommit(id));
        commit.dataset.commit = id;
        const dot = element('span', 'git-dot');
        dot.setAttribute('aria-hidden', 'true');
        if (parents.some((parent) => !commits.has(parent)))
            dot.classList.add('cut');
        dot.classList.toggle('head', id === history.head);
        const fullSubject = subject || '（無標題）';
        commit.title = fullSubject;
        commit.setAttribute('aria-label', fullSubject + ' · ' + id.slice(0, 8));
        commit.append(dot, element('span', 'git-commit-text', fullSubject), element('code', '', id.slice(0, 8)));
        if (id === history.head && !history.headRef)
            commit.append(element('span', 'git-current', '分離的 HEAD'));
        commitButtons.set(id, commit);
        stage.append(commit);
    }
    function selectCommit(id, showDetails = true) {
        const commit = commits.get(id);
        if (!commit)
            return;
        const branch = activeRef && branches.get(activeRef);
        const activePath = branch ? traceBranch(branch.tip, commits) : new Set();
        state.ref = activeRef;
        state.sha = id;
        if (branch)
            stage.style.setProperty('--trace-line', coat(branch).line);
        for (const edge of segments) {
            const traced = edge.firstParent && activePath.has(edge.child) && activePath.has(edge.parent);
            for (const node of edge.nodes) {
                node.classList.toggle('trace', traced);
                node.classList.toggle('dim', Boolean(branch && !traced));
            }
        }
        for (const [id, node] of joints)
            node.classList.toggle('dim', Boolean(branch && !activePath.has(id)));
        for (const [ref, node] of branchButtons)
            node.setAttribute('aria-pressed', String(ref === activeRef));
        for (const [hash, node] of commitButtons) {
            node.setAttribute('aria-pressed', String(hash === id));
            node.classList.toggle('on-path', activePath.has(hash));
        }
        if (showDetails) notify({ commit, branch });
    }
    if (state.ref && !branches.has(state.ref))
        activeRef = state.ref = undefined;
    if (state.sha && commits.has(state.sha))
        selectCommit(state.sha, false);
    return {
        element: stage, width, height: layout.height,
        points: new Map(layout.rows.map(({ commit, lane, y }) => [commit.id, { x: laneX(lane), y }])),
        selectCommit(id) {
            if (!commits.has(id))
                return false;
            activeRef = undefined;
            selectCommit(id);
            commitButtons.get(id)?.focus({ preventScroll: true });
            return true;
        }
    };
}
function laneX(lane) {
    return GRAPH_INSET + lane * LANE_WIDTH;
}
function drawArm(x, y, endY, coat, origin) {
    const node = element('span', 'git-arm');
    node.setAttribute('aria-hidden', 'true');
    node.style.left = x + 'px';
    node.style.top = y + 'px';
    node.style.width = ARM_WIDTH + 'px';
    node.style.height = (endY - y + 1) + 'px';
    setCoat(node, coat, y - origin);
    return node;
}
/** A quarter-circle of constant width. The flat face ends at the parent's side. */
function drawFork(child, parent, coat, origin) {
    const half = ARM_WIDTH / 2;
    const radius = Math.abs(child.x - parent.x) - half;
    const width = radius + half;
    const height = parent.y - child.y;
    const turn = height - radius;
    const rightOfParent = child.x > parent.x;
    const node = element('span', 'git-fork');
    node.setAttribute('aria-hidden', 'true');
    node.style.left = (rightOfParent ? parent.x + half : child.x - half) + 'px';
    node.style.top = child.y + 'px';
    node.style.width = width + 'px';
    node.style.height = (height + half) + 'px';
    node.classList.toggle('git-fork-left', !rightOfParent);
    // Two concentric curves keep the same separation through the bend. The inset
    // draws the pencil border without extending into the parent or across the seam.
    const shape = (inset) => {
        const outer = radius + half - inset;
        const inner = radius - half + inset;
        return [
            'path("M', inner, '0 H', outer, 'V', turn,
            'A', outer, outer, '0 0 1 0', height + half - inset,
            'V', height - half + inset, 'A', inner, inner, '0 0 0', inner, turn,
            'Z")'
        ].join(' ');
    };
    node.style.clipPath = shape(0);
    const fill = element('span', 'git-arm git-fork-fill');
    fill.style.clipPath = shape(1);
    setCoat(fill, coat, child.y - origin);
    node.style.setProperty('--outline', coat.line);
    node.append(fill);
    return node;
}
function setCoat(node, coat, offset = 0) {
    node.dataset.coat = coat.name;
    node.style.setProperty('--fur', coat.fur);
    node.style.setProperty('--marking', coat.marking);
    node.style.setProperty('--pad', coat.pad);
    node.style.setProperty('--outline', coat.line);
    node.style.setProperty('--arm-offset', -offset + 'px');
}
function segment(start, end, colour) {
    const node = element('span', 'git-segment');
    node.setAttribute('aria-hidden', 'true');
    const dx = end.x - start.x;
    const dy = end.y - start.y;
    node.style.left = start.x + 'px';
    node.style.top = start.y + 'px';
    node.style.width = Math.hypot(dx, dy) + 'px';
    node.style.transform = 'rotate(' + Math.atan2(dy, dx) + 'rad)';
    if (colour)
        node.style.setProperty('--git-line', colour);
    return node;
}
function graphButton(x, y, kind, press) {
    const node = button('', press, 'git-row ' + kind);
    node.style.top = y + 'px';
    node.style.setProperty('--lane-x', x + 'px');
    node.setAttribute('aria-pressed', 'false');
    return node;
}
function button(label, press, className = '') {
    const node = element('button', className, label);
    node.type = 'button';
    node.addEventListener('click', press);
    return node;
}
function element(tag, className = '', text = '') {
    const node = document.createElement(tag);
    if (className)
        node.className = className;
    if (text)
        node.textContent = text;
    return node;
}
