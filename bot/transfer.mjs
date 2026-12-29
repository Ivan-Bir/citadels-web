import { bit } from "./network.mjs";
const flip = 0.5;
const prize = 0.3;
const forecast = 0.8;
const wager = 0.3;
function utility(ctx, p, role, order, position, who) {
    const { room, setup, api } = ctx;
    const gold = p.gold,
        hand = p.cards;
    const budget = gold + api.getResourceGold(p.city, setup.rules);
    const shade = api.getCharacterIncome(p.city, role);
    const active = hand > 0 || gold >= 3;
    const end = ctx.closest === 1;
    const crown = who.indexOf(8);
    const neighbor = crown !== -1 && [1, 4].includes(Math.abs(crown - position));
    let wealth = 0,
        draw = 0,
        revenue = 0,
        pressure = 0;
    switch (role) {
        case "7_2":
            return end ? -4.3 : p.left < 4 ? -1.35 : !active ? 1.4 : 0.1;
        case "9_4":
            return end ? -1.6 : 0.7;
        case "2_4":
            wealth = 1.8;
            draw = 0.9;
            pressure = 0.6;
            break;
        case "3_4":
            draw = 1;
            pressure = 0.5;
            break;
        case "4_2":
            wealth = shade + 0.78;
            draw = 0.23;
            pressure = 0.26;
            break;
        case "5_3":
            draw = shade;
            pressure = 0.3;
            break;
        case "6_4":
            wealth = 2;
            revenue = shade;
            break;
        case "8_4":
            wealth = shade;
            pressure = budget + shade >= 5 ? 1 : 0.25;
            break;
        case "9_2":
            wealth = neighbor ? 3 : 0;
            break;
        case "6_1":
            wealth = 1 + shade;
            break;
        case "7_1":
            draw = 2;
            pressure = hand && budget >= 4 ? 1 : 0;
            break;
        case "3_2":
            draw = 1;
            pressure = 0.75;
            break;
        case "3_1":
            draw = Math.max(0, 3 - hand);
            pressure = 0.6;
            break;
        case "8_3":
            pressure = 2;
            wealth = shade;
            break;
        default:
            wealth = shade;
    }
    let finish = 0;
    if (end && p.ready) {
        const cash = budget + wealth;
        const early = (9 - Number(role[0])) * 0.17;
        finish = early + (cash >= 4 ? 1 : 0) + (hand + draw >= 1 ? 1 : 0);
    }
    const scarce = gold < 3;
    const safe = Number(role[0] <= "3");
    return (
        pressure +
        revenue +
        Math.min(4, wealth) * (scarce ? 0.85 : 0.52) +
        Math.min(3, draw) * (hand === 0 ? 1.5 : hand === 1 ? 1 : 0.44) +
        finish +
        safe * 0.18
    );
}
// The strong/weak swap is a common policy. Keep the original posterior
// untouched so the real swap can update it once, when announced
export function transfer(ctx, ranking) {
    const { room, me, rivals, api, setup, draftPosition, pickOrder } = ctx;
    if (room.characterInGame[0] !== "1_4" || room.characterFace.includes("1_4")) return;
    const roles = room.characterInGame;
    const seats = pickOrder.map((slot) => (slot === me.slot ? me : rivals.find((p) => p.slot === slot)));
    const pairs = seats.map((actor) => {
        const others = seats.filter((p) => p !== actor).sort((a, b) => b.strength - a.strength);
        return [seats.indexOf(others[0]), seats.indexOf(others.at(-1))];
    });
    const meIndex = draftPosition;
    const race = ctx.closest === 1;
    const stage = race ? 0.046 : ctx.closest === 2 ? 0.038 : 0.032;
    for (const o of ranking) {
        const paths = o.table.paths;
        const role = o.role;
        const mass = paths.reduce((s, p) => s + p.mass, 0);
        let change = 0,
            exposed = 0,
            us = 0,
            denial = 0,
            miss = 0,
            receipt = 0;
        if (role === "1_4") {
            const rivals = seats.filter((p) => p !== me);
            const payoff = rivals
                .map((p) => Math.max(0, ...o.table.response.map((t) => t.owners[p.slot] ?? 0)))
                .sort((a, b) => b - a);
            const bounty = 2 * (payoff[0] + payoff[1]);
            const dry = ctx.closest === 1 ? 0 : me.gold >= 5 ? 0.5 : 1;
            o.tableScore += prize * dry * 0.026 * (bounty - 2.3) + prize * (ctx.closest > 2 ? 0.022 : 0);
            continue;
        }
        const k = bit(role);
        for (const z of paths) {
            const i = z.who.indexOf(1);
            const q = z.mass / mass;
            if (i < 0) continue;
            const [a, b] = pairs[i];
            const who = z.who.slice();
            [who[a], who[b]] = [who[b], who[a]];
            const ours = who[meIndex];
            const newRole = roles[31 - Math.clz32(ours)];
            if (ours !== k) {
                const other = meIndex === a ? b : a;
                exposed += q;
                us += q * utility(ctx, me, newRole, seats, meIndex, who);
                const benefit = utility(ctx, seats[other], role, seats, other, who);
                denial += q * (a === meIndex ? 0.4 : 1) * (benefit - 1.8);
            }
            if (ours === 2 || ours === 1) continue;
            const bandit = who.indexOf(2);
            if (bandit !== -1 && roles[1] === "2_4") {
                const stake = (me.cards === 1 ? 1.2 : 0.5) + (me.gold ? 1 : 0);
                const target = ["4_2", "8_4", "6_4"].includes(newRole)
                    ? 0.42
                    : ["5_3", "3_4", "9_2", "7_2"].includes(newRole)
                    ? 0.13
                    : 0.22;
                miss += q * stake * target;
            }
        }
        change = -o.tableScore * exposed + (us - 1.85 * exposed - wager * denial) * stage;
        o.transfer = { change, exposed, us, denial };
        o.tableScore += flip * change - forecast * miss * 0.072;
    }
}
