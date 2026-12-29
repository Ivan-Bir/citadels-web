// Decode once. A layer is stored as one scale, the input-major weight
// matrix and one bias per output. No evaluation of generated source
export function decodeNetwork(layers) {
    return layers.map(([n, m, scale, encoded]) => {
        const data = atob(encoded);
        if (data.length !== 2 * (n + 1) * m) throw new Error("Invalid layer size");
        const values = new Float32Array(data.length / 2);
        for (let i = 0; i < values.length; i++) {
            const raw = data.charCodeAt(2 * i) | (data.charCodeAt(2 * i + 1) << 8);
            values[i] = ((raw << 16) >> 16) * scale;
        }
        return {n, m, weights: values.subarray(0, n * m), bias: values.subarray(n * m)};
    });
}

function add({weights, m}, x, start, out) {
    for (let j = 0; j < x.length; j++) {
        const value = x[j];
        if (!value) continue;
        let k = (start + j) * m;
        for (let i = 0; i < m; i++) out[i] += value * weights[k++];
    }
    return out;
}

function relu(x) {
    for (let i = 0; i < x.length; i++) if (x[i] < 0) x[i] = 0;
    return x;
}

// Evaluate the common board features once per decision. All branches
// of this search share this prefix and the same intermediate buffers
export function prepare(network, board) {
    const [a, b, c] = network;
    const base = add(a, board, 0, a.bias.slice());
    const one = base.slice(), two = b.bias.slice();
    return x => {
        if (board.length + x.length !== a.n) throw new Error("Invalid feature count");
        one.set(base);
        add(a, x, board.length, one);
        two.set(b.bias);
        add(b, relu(one), 0, two);
        return add(c, relu(two), 0, c.bias.slice());
    };
}

// Bit k belongs to rank k + 1. No seat identifier enters the network
export const bit = id => id ? 1 << (Number(id[0]) - 1) : 0;
export const mask = roles => roles.reduce((n, role) => n | bit(role), 0);
export const rankIndex = flag => 31 - Math.clz32(flag);
const flags = Array.from({length: 9}, (_, i) => 1 << i);
export const members = Array.from({length: 512}, (_, set) => flags.filter(k => k & set));
export const bits = set => flags.slice(0, 8).map(k => Number(!!(set & k)));
export const onehot = set => flags.map(k => Number(!!(set & k)));

// Mix in a small uniform probability to allow for unfamiliar opponents
export function probabilities(logits, allowed, temperature = 1, floor = 0.025) {
    const moves = members[allowed];
    const p = [];
    let sum = 0, max = -Infinity;
    for (const k of moves) max = Math.max(max, logits[rankIndex(k)]);
    for (const k of moves) sum += p[k] = Math.exp((logits[rankIndex(k)] - max) / temperature);
    for (const k of moves) p[k] = (1 - floor) * p[k] / sum + floor / moves.length;
    return p;
}
