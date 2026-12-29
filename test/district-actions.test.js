'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {playingRoom,district}=require('../test-support/game.cjs');
function fixture(){const x=playingRoom(); const {game}=x;
 for(const slot of Object.keys(game.state.players)){game.state.players[slot].hand=[];game.room.playerHand[slot]=0;game.room.playerDistricts[slot]=[];game.room.playerGold[slot]=20;}
 game.room.turnId=1;game.room.roundNumber=2;game.room.buildDistricts=5;game.state.alchemistCoins=0;
 return x;}
function hand(game,cards){game.state.players[0].hand=cards;game.room.playerHand[0]=cards.length;}
const districtReceipts = messages => messages.filter(message => message.event === "state")
    .flatMap(message => message.data.payoutReceipts || []).filter(receipt => receipt.district);

test("the Witch collects Tax Collector and Queen bonuses on her own portrait with the actual amounts", () => {
    for (const [role, tax, neighbor, share, expected] of [
        ["9_3", 6, 1, false, 6], ["9_3", 6, 1, true, 3], ["9_3", 0, 1, false, 0],
        ["9_2", 0, 1, false, 3], ["9_2", 0, 1, true, 2], ["9_2", 0, 2, false, 0]
    ]) {
        const {game, messages} = fixture();
        Object.assign(game.room, {currentCharacter: role, currentPlayer: 3, witched: role, witchedstate: 2, tax,
            banditMarks: share ? {share: role} : {}, tookResource: false});
        game.state.characterRoles = {"1_2": 0, "4_1": neighbor, [role]: 3};
        game.room.playerCharacter[neighbor] = ["4_1"];
        game.state.banditRecipient = 2;
        game.userEvent(game.room.playerSlots[3], "take-resources", ["coins"]);
        const payouts = messages.filter(m => m.event === "state").flatMap(m => m.data.payoutReceipts || []).filter(r => r.role === role);
        assert.deepEqual(payouts, expected ? [{slot: 0, character: "1_2", role, gold: expected, cards: 0}] : []);
        const lights = messages.flatMap(m => m.data?.roleEffects || []).filter(e => e.type === "queen-neighbor");
        assert.deepEqual(lights, role === "9_2" && expected ? [{type: "queen-neighbor", slot: 0, character: "1_2", role: "4_1", targetSlot: 1}] : []);
        if (role === "9_3") assert.equal(game.room.tax, 0);
    }
});

test("Emperor transfers the crown once and shows only the resource actually received", () => {
    for (const [resource, available] of [["coin", true], ["card", true], ["coin", false], ["card", false]]) {
        const {game, messages} = fixture();
        game.room.king = 2;
        game.room.currentCharacter = "4_2";
        game.state.players[0].action = "emperor-action";
        game.state.players[1].hand = available ? [district("temple")] : [];
        game.room.playerHand[1] = game.state.players[1].hand.length;
        game.room.playerGold[1] = available ? 1 : 0;
        game.userEvent("host", "emperor-crown", [1, resource]);
        game.userEvent("host", "emperor-crown", [1, resource]);
        assert.deepEqual(messages.flatMap(m => m.data?.roleEffects || []), [{
            type: "emperor-crown", slot: 0, character: "4_2", fromSlot: 2, targetSlot: 1, payment: available ? resource : null
        }]);
        assert.deepEqual(messages.flatMap(m => m.data?.payoutReceipts || []), available ? [{
            slot: 0, character: "4_2", role: "4_2", gold: Number(resource === "coin"), cards: Number(resource === "card")
        }] : []);
    }
});

test("special construction identifies only public departing and arriving instances on success", () => {
    for (const [event, kind, args, sourceEffect] of [
        ["build", "necropolis", [0]], ["build", "den_of_thieves", [0]],
        ["build-necropolis", "necropolis", [1, 0], "necropolis"],
        ["framework-action", "manor", [0, 1], "framework"],
        ["framework-action", "necropolis", [0, 1], "framework"],
        ["build-den-of-thieves", "den_of_thieves", [[1], 0]]
    ]) {
        const {game, messages} = fixture();
        const city = ["market", "framework", "temple"].map(district);
        const sourceId = "district-42", building = district(kind);
        city[1].instanceId = sourceId;
        game.room.playerDistricts[0] = city;
        hand(game, [building, district("castle")]);
        game.room.buildDistricts = 0;
        game.userEvent("host", event, args);
        assert.ok(!messages.some(message => message.data?.cityAction));
        game.room.buildDistricts = 1;
        game.userEvent("host", event, args);
        game.userEvent("host", "take-resources", ["coins"]);
        const signals = messages.filter(message => message.event === "state" && message.data.cityAction);
        assert.equal(signals.length, 1, event);
        assert.ok(signals[0].target.has("spectator"));
        const moves = [];
        if (sourceEffect) moves.push({instanceId: sourceId, from: {slot: 0, index: 1}, effect: sourceEffect});
        moves.push({instanceId: building.instanceId, to: {slot: 0, index: city.length - 1}, effect: kind === "manor" ? "framework" : kind});
        assert.deepEqual(JSON.parse(JSON.stringify(signals[0].data.cityAction)), {type: "construction", moves});
        assert.equal(game.getSnapshot().room.cityAction, undefined);
    }
});

test("Arsenal snapshots both positions before removal even when the target precedes it in the same city", () => {
    for (const owner of [0, 1]) {
        const {game, messages} = fixture();
        const chest = {...district("old_chest"), instanceId: "district-20"};
        const arsenal = {...district("arsenal"), instanceId: "district-21"};
        const chestId = chest.instanceId, arsenalId = arsenal.instanceId;
        game.room.playerDistricts[0] = [owner === 0 ? chest : district("temple"), arsenal];
        if (owner === 1) game.room.playerDistricts[1] = [chest];
        game.userEvent("host", "arsenal-destroy", [owner, 0, 1]);
        game.userEvent("host", "arsenal-destroy", [owner, 0, 1]);
        const packets = messages.filter(message => message.data?.cityAction);
        assert.equal(packets.length, 1);
        const {sound, cityAction, payoutReceipts} = packets[0].data;
        assert.equal(sound, "arsenal");
        assert.equal(cityAction.type, "arsenal");
        assert.equal(packets[0].data.rankEightAction, null);
        assert.deepEqual(cityAction.moves.map(move => [move.instanceId, move.from]), [
            [chestId, {slot: owner, index: 0}], [arsenalId, {slot: 0, index: 1}]
        ]);
        assert.equal(payoutReceipts[0].sourceId, chestId);
        assert.deepEqual(game.state.districtDiscard, [district("old_chest"), district("arsenal")]);
    }
});

test("district activations publish the source and actual signed amounts once for the whole table", () => {
    const {game, messages} = fixture();
    const city = ["laboratory", "forgery", "architects_workshop", "museum"].map(district);
    game.room.playerDistricts[0] = city;
    game.room.banditShareSlot = 0;
    game.state.banditRecipient = 1;
    hand(game, [district("manor"), district("church")]);
    game.state.districtDeck = [district("market")];
    game.state.districtDiscard = [];
    game.userEvent("host", "laboratory-action", [0, 0]);
    game.userEvent("host", "laboratory-action", [0, 0]);
    game.userEvent("host", "forgery-action", [1]);
    game.userEvent("host", "architects-workshop-action", [2]);
    game.userEvent("host", "museum-action", [0, 3]);
    const packets = messages.filter(message => message.event === "state" && message.data.payoutReceipts);
    assert.ok(packets.every(message => message.target.has("spectator")));
    assert.deepEqual(districtReceipts(messages), city.map((source, index) => ({
        slot: 0, character: "8_1", district: source.type, sourceId: source.instanceId,
        ...[{gold: 1, cards: -1}, {gold: -2, cards: 1}, {gold: -2, cards: 0}, {gold: 0, cards: 0, points: 1}][index]
    })));
    assert.equal(game.getSnapshot().room.payoutReceipts, undefined);
});

test("Abbot's coin travels from the richest target once, to the portrait actually using the ability", () => {
    for (const witched of [false, true]) {
        const {game, messages} = fixture();
        game.room.currentCharacter = "5_2";
        if (witched) Object.assign(game.room, {witched: "5_2", witchedstate: 1});
        game.state.players[0].action = "abbat-action";
        game.room.playerGold[1] = 30;
        if (witched) game.room.playerCharacter[1] = ["4_1"];
        for (const target of [0, 2, 1, 1]) game.userEvent("host", "abbat-steal", [target]);
        const transfers = messages.flatMap(m => m.data?.payoutReceipts || []);
        assert.deepEqual(transfers, [
            {slot: 0, character: witched ? "1_2" : "5_2", role: "5_2", fromSlot: 1, gold: 1, cards: 0},
            {slot: 1, character: witched ? "4_1" : null, role: "5_2", gold: -1, cards: 0}
        ]);
        assert.equal(game.room.playerGold[1], 29);
    }
});

test("Cardinal's buyer sees the full payment and only the cards retained after sharing, without revealing a hidden role", () => {
    const {game, messages} = fixture();
    game.room.currentCharacter = "5_3";
    game.state.players[0].action = "cardinal-action";
    game.room.playerGold[0] = 1;
    game.room.playerCharacter[1] = [0];
    game.state.players[1].character = ["8_1"];
    game.room.banditShareSlot = 1;
    game.state.banditRecipient = 2;
    hand(game, ["castle", "church", "market", "temple"].map(district));
    game.userEvent("host", "cardinal-sell", [1, 0, [1, 2]]);
    assert.ok(!messages.some(m => m.data?.payoutReceipts));
    game.userEvent("host", "cardinal-sell", [1, 0, [1, 2, 3]]);
    const transfers = messages.flatMap(m => m.data?.payoutReceipts || []);
    assert.deepEqual(transfers.find(effect => effect.role === "5_3"),
        {slot: 1, character: null, role: "5_3", fromSlot: 0, gold: -3, cards: 2});
    assert.equal(transfers.find(effect => effect.role === "2_4").cards, 1);
});
test('construction uses permanent discount plus every Factory but preserves nominal',()=>{
 const {game}=fixture();game.room.playerDistricts[0]=[district('factory'),district('factory')];
 hand(game,[{...district('museum'),buildDiscount:2}]);game.slotEventHandlers.build(0,0);
 assert.equal(game.room.playerGold[0],20); assert.equal(game.room.playerDistricts[0][2].cost,4);
 assert.equal(game.room.playerDistricts[0][2].buildDiscount,2);
});

test('Monuments already worth four city positions leave the next Monument worth one',()=>{
 const {game}=fixture();game.state.maxDistricts=6;
 game.room.playerDistricts[0]=[district('monument'),district('monument'),district('catacombs')];
 hand(game,[district('monument'),district('catacombs')]);
 game.state.gameRules.duplicateLimit=5;
 game.slotEventHandlers.build(0,0);
 assert.equal(game.room.playerScoreDetails[0].citySize,5);
 game.slotEventHandlers.build(0,0);
 assert.equal(game.room.playerScoreDetails[0].citySize,5);
 assert.equal(game.room.ender,null);
 hand(game,[district('manor')]);game.slotEventHandlers.build(0,0);assert.equal(game.room.ender,0);
});

test('each Laboratory and Forge has its own use, rejecting replay and foreign source',()=>{
 const {game}=fixture();game.room.playerDistricts[0]=[district('laboratory'),district('laboratory'),district('forgery'),district('forgery')];
 hand(game,[district('manor'),district('temple'),district('church')]);
 game.slotEventHandlers['laboratory-action'](0,0,0);game.slotEventHandlers['laboratory-action'](0,0,0);
 assert.equal(game.room.playerGold[0],22);assert.equal(game.room.playerHand[0],2);
 game.slotEventHandlers['laboratory-action'](0,0,1);assert.equal(game.room.playerGold[0],24);
 game.slotEventHandlers['forgery-action'](0,2);game.slotEventHandlers['forgery-action'](0,3);
 assert.equal(game.room.playerGold[0],20);assert.equal(game.room.playerHand[0],7);
 game.slotEventHandlers['forgery-action'](0,0);assert.equal(game.room.playerGold[0],20);
 game.room.turnId++;game.slotEventHandlers['laboratory-action'](0,0,0);assert.equal(game.room.playerGold[0],22);
});

test('Workshop discounts current hand per source and preserves discount on theft',()=>{
 const {game}=fixture();game.room.playerDistricts[0]=[district('architects_workshop'),district('architects_workshop')];
 hand(game,[district('manor'),district('factory')]);
 game.slotEventHandlers['architects-workshop-action'](0,0);game.slotEventHandlers['architects-workshop-action'](0,0);
 game.slotEventHandlers['architects-workshop-action'](0,1);
 assert.equal(game.room.playerGold[0],16);assert.equal(game.state.alchemistCoins,0);
 assert.deepEqual(game.state.players[0].hand.map(c=>c.buildDiscount),[2,2]);
 game.room.currentPlayer=1;game.state.players[1].action='wizard-player-action';
 game.slotEventHandlers['wizard-choose-player'](1,0);game.slotEventHandlers['wizard-choose-card'](1,0);
 assert.equal(game.state.players[1].hand[0].buildDiscount,2);
});

test('ordinary gold uses the configured base once and only records the actual mine bonus', () => {
    const {game} = playingRoom({rules: {resourceGold: 4, resourceCards: 1}});
    assert.equal(game.room.playerGold[0], 2);
    game.room.playerDistricts[0] = ['gold_mine', 'gold_mine'].map(district);
    game.userEvent('host', 'take-resources', ['coins']);
    game.userEvent('host', 'take-resources', ['coins']);
    assert.equal(game.room.playerGold[0], 8);
    const history = game.room.roleHistory['8_1'];
    assert.deepEqual(history.actions, [{type: 'resource', gold: 6, cards: 0}]);
    assert.deepEqual(history.districts, [{district: 'gold_mine', gold: 2}]);
});

test('custom card choice survives restore and stays separate from Tower, Observatory and Library', () => {
    for (const [base, extras, keep] of [[1, [], 1], [4, [], 1], [3, ['observatory'], 1], [4, ['observatory', 'library'], 5]]) {
        const {game} = playingRoom({rules: {resourceGold: 3, resourceCards: base}});
        game.room.playerDistricts[0] = ['divination_tower', ...extras].map(district);
        const restored = fixture().game;
        restored.setSnapshot(JSON.parse(JSON.stringify(game.getSnapshot())));
        assert.equal(restored.room.gameSetup.rules.resourceGold, 3);
        assert.equal(restored.room.gameSetup.rules.resourceCards, base);
        const handSize = restored.room.playerHand[0];
        const player = restored.state.players[0];
        restored.userEvent('host', 'divination-tower-action', [0]);
        assert.equal(player.choose.length, 3);
        restored.userEvent('host', 'district-peek-close', []);
        restored.userEvent('host', 'take-resources', ['card']);
        if (keep === 1) {
            assert.equal(player.choose.length, base + Number(extras.includes('observatory')));
            restored.userEvent('host', 'take-card', [player.choose.length - 1]);
        }
        assert.equal(restored.room.phase, 2);
        assert.equal(restored.room.playerHand[0], handSize + keep);
        const effects = restored.room.roleHistory['8_1'].districts;
        assert.equal(effects.some(effect => effect.district === 'observatory'), extras.includes('observatory'));
    }
});

test('Tower privately peeks before resources, cannot take a peeked card and resumes role',()=>{
 const {game,messages}=fixture();game.room.playerDistricts[0]=[district('divination_tower'),district('observatory'),district('observatory')];
 game.state.districtDeck=[district('manor'),district('temple'),district('church'),district('market'),district('castle')];
 game.state.players[0].action='warlord-action';const before=JSON.stringify(game.state.districtDeck);
 game.slotEventHandlers['divination-tower-action'](0,0);
 assert.equal(game.room.phase,3);
 assert.deepEqual(game.state.players[0].choose.map(card => card.type), ['manor', 'temple', 'church']);
 assert.equal(game.room.tookResource,false);game.slotEventHandlers['take-card'](0,0);
 assert.equal(game.room.playerHand[0],0);assert.equal(JSON.stringify(game.state.districtDeck),before);
 assert.ok(messages.filter(m=>m.event==='state').every(m=>!('choose' in m.data)));
 game.slotEventHandlers['district-peek-close'](0);
 assert.equal(game.room.phase,2);assert.equal(game.state.players[0].action,'warlord-action');
 game.slotEventHandlers['divination-tower-action'](0,0);assert.equal(game.room.phase,2);
});

test('Tower always previews three cards while only the actual resource draw scales with Observatories', () => {
    for (const count of [0, 1, 2]) {
        const {game} = fixture();
        game.room.playerDistricts[0] = [district('divination_tower'), ...Array.from({length: count}, () => district('observatory'))];
        const deck = ['manor', 'temple', 'church', 'market', 'castle'].map(district);
        game.state.districtDeck = deck.slice();
        game.userEvent('host', 'divination-tower-action', [0]);
        assert.deepEqual(game.state.players[0].choose, deck.slice(0, 3));
        assert.notEqual(game.state.players[0].choose[0], deck[0]);
        game.userEvent('host', 'district-peek-close', []);
        game.userEvent('host', 'take-resources', ['card']);
        assert.deepEqual(game.state.players[0].choose, deck.slice(0, 2 + count));
    }
});

test('Conspiracies keep latest distinct targets within capacity and never publish roles',()=>{
 const {game,messages}=fixture();game.room.characterInGame=Array.from({length:8},(_,i)=>(i+1)+'_1');game.state.playersCount=5;
 for(const i of [0,1,2])game.room.playerDistricts[i]=[district('conspirators_house')];
 for(const [slot,role] of [[0,'1_1'],[1,'2_1'],[2,'3_1']]){game.room.currentPlayer=slot;game.state.players[slot].action=null;game.slotEventHandlers['conspirators-house-action'](slot,0,role);}
 assert.deepEqual(game.state.pendingConspiracies.map(x=>x.characterId),['2_1','3_1']);
 assert.deepEqual(game.state.players[0].conspiratorTargets,[]);
 assert.deepEqual(game.room.conspiratorEffects.map(x=>x.ownerSlot),[1,2]);
 assert.ok(game.room.conspiratorEffects.every(x=>!('characterId' in x)));
 assert.equal(game.room.playerGold[2],20);
 game.room.currentPlayer=2;game.slotEventHandlers['conspirators-house-action'](2,0,'4_1');
 assert.deepEqual(game.state.pendingConspiracies.map(x=>x.characterId),['2_1','3_1']);
});

test('Judicial Chamber schedules next round, cannot repeat, and ban blocks paid and free builds',()=>{
 const {game,messages}=fixture();game.room.playerDistricts[0]=[district('judicial_chamber'),district('framework')];
 game.slotEventHandlers['judicial-chamber-action'](0,0);
 assert.equal(game.state.buildingBanRound,3);assert.equal(game.room.buildingBan||false,false);
 assert.equal(game.room.nextRoundBuildingBan,true);assert.equal(game.room.playerDistricts[0][0].judicialUsed,true);
 game.room.roundNumber=3;game.slotEventHandlers['judicial-chamber-action'](0,0);assert.equal(game.state.buildingBanRound,3);
 game.room.buildingBan=true;hand(game,[district('stable'),district('necropolis')]);
 messages.length=0;
 game.slotEventHandlers.build(0,0);game.slotEventHandlers['framework-action'](0,0,1);game.slotEventHandlers['build-necropolis'](0,1);
 assert.equal(game.room.playerHand[0],2);assert.equal(game.room.playerDistricts[0].length,2);
 assert.equal(game.room.playerGold[0],20);
 const refusals=messages.filter(message=>message.event==='message');
 assert.equal(refusals.length,3);
 assert.ok(refusals.every(message=>message.target==='host' && message.data==='Строительство запрещено Судейской палатой'));
});

test('Mirror pays its own discounted price and permanently copies independent Museum state',()=>{
 const {game,messages}=fixture();game.room.playerDistricts[0]=[district('factory')];
 const original={...district('museum'),decoration:2,exposition:[{...district('theater'),buildDiscount:1}],actionsUsed:{museum:1}};
 game.room.playerDistricts[1]=[original];hand(game,[{...district('mirror_hall'),buildDiscount:2}]);
 game.slotEventHandlers['build-mirror'](0,0,1,0);
 const copy=game.room.playerDistricts[0][1];assert.equal(game.room.playerGold[0],17);
 assert.equal(copy.type,'museum');assert.equal(copy.cost,4);assert.equal(copy.decoration,2);
 assert.deepEqual(copy.actionsUsed,{museum:1});assert.equal(copy.exposition[0].type,'theater');
 assert.notEqual(copy,original);assert.notEqual(copy.exposition[0],original.exposition[0]);
 const event=messages.filter(message=>message.event==='state' && message.data.mirrorBuild).at(-1);
 assert.deepEqual(event.data.mirrorBuild,{slot:0,instanceId:copy.instanceId});
 assert.ok(event.target.has('host'));assert.ok(event.target.has('spectator'));
 assert.notEqual(copy.instanceId,original.instanceId);assert.ok(copy.exposition[0].instanceId);
 assert.ok(!JSON.stringify(game.getSnapshot()).includes('mirrorBuild'));
 game.slotEventHandlers['take-resources'](0,'coins');
 assert.equal(messages.filter(message=>message.event==='state').at(-1).data.mirrorBuild,undefined);
 game.state.players[0].action='warlord-action';game.slotEventHandlers.destroy(0,0,1);
 assert.ok(game.state.districtDiscard.some(c=>c.type==='museum'));assert.ok(game.state.districtDiscard.some(c=>c.type==='theater'));
 assert.equal(original.exposition.length,1);assert.equal(original.decoration,2);
});

test('end payouts all use the same initial hand/gold and effective city size',()=>{
 const {game,messages}=fixture();game.room.playerDistricts[0]=[district('poor_house'),district('poor_house'),district('park'),district('park'),district('artisans_court'),district('artisans_court'),district('catacombs')];
 game.state.turnStartCitySize=7;game.room.playerGold[0]=0;game.room.tookResource=true;
 game.state.characterRoles={};game.state.currentIndCharacter=1;game.room.currentCharacter='1_1';game.room.ender=0;
 game.slotEventHandlers['end-turn'](0);
 assert.equal(game.room.playerGold[0],4);assert.equal(game.room.playerHand[0],4);
 const effects=districtReceipts(messages);
 assert.deepEqual(effects.map(r=>[r.character,r.gold,r.cards]),[['1_1',1,0],['1_1',1,0],['1_1',0,2],['1_1',0,2],['1_1',1,0],['1_1',1,0]]);
 assert.deepEqual(effects.map(r=>r.sourceId),game.room.playerDistricts[0].slice(0,6).map(card=>card.instanceId));
});
test('income counts premium basic and each magic school, resources use each mine/observatory',()=>{
 const {game}=fixture();game.room.playerDistricts[0]=[district('citadel'),district('prison'),district('school_of_magic'),district('school_of_magic')];
 game.room.incomeAction=true;game.slotEventHandlers['take-income'](0);assert.equal(game.room.playerGold[0],25);
 game.room.playerDistricts[0]=[district('gold_mine'),district('gold_mine')];game.slotEventHandlers['take-resources'](0,'coins');assert.equal(game.room.playerGold[0],29);
 game.room.tookResource=false;game.room.playerDistricts[0]=[district('observatory'),district('observatory')];game.slotEventHandlers['take-resources'](0,'card');assert.equal(game.state.players[0].choose.length,4);
});

test('live score uses new bonuses and each scoring instance without a color for Bridge',()=>{
 const {game}=fixture();game.room.playerDistricts[0]=[district('stone_bridge'),district('catacombs'),{...district('winery'),wineAge:5},district('dragon_gate'),district('dragon_gate')];
 game.slotEventHandlers['take-resources'](0,'coins');
 assert.equal(game.room.playerScore[0],31); // nominal20 + fixed11
});
test('specific Framework and Arsenal sources are consumed, preserving another copy',()=>{
 const {game}=fixture();const f0={...district('framework'),decoration:1},f1={...district('framework'),decoration:2};
 game.room.playerDistricts[0]=[f0,f1];hand(game,[district('manor')]);
 game.slotEventHandlers['framework-action'](0,0,1);assert.equal(game.room.playerDistricts[0][0],f0);
 assert.equal(game.room.playerDistricts[0].length,2);assert.equal(game.room.playerGold[0],20);
 const a0={...district('arsenal'),decoration:1},a1={...district('arsenal'),decoration:2};game.room.playerDistricts[0]=[a0,a1];game.room.playerDistricts[1]=[district('church')];
 game.slotEventHandlers['arsenal-destroy'](0,1,0,1);assert.equal(game.room.playerDistricts[0][0],a0);assert.equal(game.room.playerDistricts[0].length,1);
});

test("Framework consumes the chosen source only after a valid free Mirror copy", () => {
    const {game, messages} = fixture();
    const framework = district("framework");
    const museum = {...district("museum"), instanceId: "original", exposition: [{...district("church"), instanceId: "exhibit"}]};
    game.room.playerDistricts[0] = [district("framework"), framework];
    game.room.playerDistricts[1] = [district("theater"), museum];
    game.room.playerGold[0] = 0;
    hand(game, [district("mirror_hall")]);
    const revision = game.room.stateRevision;
    const choose = (rev, slot, index) => game.userEvent("host", "framework-action", [0, 1, rev, slot, index]);
    choose(revision - 1, 1, 1);
    choose(revision, 0, 0);
    choose(revision, 1, 0);
    assert.equal(game.room.playerDistricts[0][1], framework);
    assert.equal(game.room.playerHand[0], 1);
    choose(revision, 1, 1);
    choose(revision, 1, 1);
    const [remaining, copy] = game.room.playerDistricts[0];
    assert.notEqual(remaining, framework);
    assert.equal(remaining.type, "framework");
    assert.equal(copy.type, "museum");
    assert.notEqual(copy.instanceId, museum.instanceId);
    assert.notEqual(copy.exposition[0].instanceId, museum.exposition[0].instanceId);
    assert.ok(game.state.districtDiscard.includes(framework));
    assert.equal(game.room.playerHand[0], 0);
    assert.equal(game.room.playerGold[0], 0);
    assert.equal(game.room.buildDistricts, 4);
    assert.ok(messages.some(m => m.event === "state" && m.data.mirrorBuild?.instanceId === copy.instanceId && m.data.cityAction?.type === "construction"));
});

test('Mirror rejects own city, Theater and excess duplicates; ordinary mode stays Mirror',()=>{
 const {game}=fixture();game.room.playerDistricts[0]=[district('manor')];game.room.playerDistricts[1]=[district('theater'),district('manor'),district('monument')];hand(game,[district('mirror_hall')]);
 for(const [slot,index] of [[0,0],[1,0],[1,1]])game.slotEventHandlers['build-mirror'](0,0,slot,index);
 assert.equal(game.room.playerHand[0],1);assert.equal(game.room.playerGold[0],20);
 game.slotEventHandlers['build-mirror'](0,0);assert.equal(game.room.playerDistricts[0][1].type,'mirror_hall');
 assert.equal(game.room.playerGold[0],14);
});
test('a Monument built fifth can finish the city for five gold', () => {
    const {game, messages} = fixture();
    game.state.maxDistricts = 5;
    game.room.playerDistricts[0] = ['market', 'tavern', 'temple', 'prison'].map(district);
    hand(game, [district('monument')]);
    game.room.playerGold[0] = 4;
    game.userEvent('host', 'build', [0]);
    assert.equal(game.room.playerHand[0], 1);
    game.room.playerGold[0] = 5;
    game.userEvent('host', 'build', [0]);
    assert.equal(game.room.playerGold[0], 0);
    assert.equal(game.room.playerScoreDetails[0].citySize, 5);
    assert.equal(game.room.ender, 0);
    assert.ok(messages.some(message => message.event === 'state' && message.data.sound === 'city-complete'));
});
test('a Mirror uses the copied Monument’s position in its new city', () => {
    const {game} = fixture();
    game.state.maxDistricts = 5;
    game.room.playerDistricts[1] = ['market', 'tavern', 'temple', 'prison', 'monument'].map(district);
    game.room.playerDistricts[0] = ['church', 'manor', 'fortress'].map(district);
    hand(game, [district('mirror_hall')]);
    game.userEvent('host', 'build-mirror', [0, 1, 4]);
    assert.equal(game.room.playerDistricts[0][3].type, 'monument');
    assert.notEqual(game.room.playerDistricts[0][3], game.room.playerDistricts[1][4]);
    assert.equal(game.room.playerGold[0], 14);
    assert.equal(game.room.playerScoreDetails[0].citySize, 5);
    assert.equal(game.room.ender, 0);
});
test('exact copy keeps mature wine and used Chamber, ordinary reconstruction resets them',()=>{
 const {game}=fixture();game.room.playerDistricts[1]=[{...district('winery'),wineAge:5},{...district('judicial_chamber'),judicialUsed:true}];
 hand(game,[district('mirror_hall'),district('mirror_hall')]);game.slotEventHandlers['build-mirror'](0,0,1,0);game.slotEventHandlers['build-mirror'](0,0,1,1);
 assert.equal(game.room.playerDistricts[0][0].wineAge,5);assert.equal(game.room.playerDistricts[0][1].judicialUsed,true);
 game.room.playerDistricts[0]=[];game.room.playerGold[0]=20;hand(game,[{...district('winery'),wineAge:5},{...district('judicial_chamber'),judicialUsed:true}]);
 game.slotEventHandlers.build(0,0);game.slotEventHandlers.build(0,0);
 assert.equal(game.room.playerDistricts[0][0].wineAge,0);assert.equal(game.room.playerDistricts[0][1].judicialUsed,false);
});
test('empty peek is unavailable and a short peek does not shuffle discard',()=>{
 const {game}=fixture();game.room.playerDistricts[0]=[district('divination_tower')];game.state.districtDeck=[];game.state.districtDiscard=[district('manor')];
 game.slotEventHandlers['divination-tower-action'](0,0);assert.equal(game.room.phase,2);assert.equal(game.room.playerDistricts[0][0].actionsUsed,undefined);
 game.state.districtDeck=[district('church')];game.slotEventHandlers['divination-tower-action'](0,0);
 assert.equal(game.state.players[0].choose.length,1);game.slotEventHandlers['district-peek-close'](0);
 assert.equal(game.state.districtDeck.length,1);assert.equal(game.state.districtDiscard.length,1);
});

test('Wizard borrowed Mirror keeps its extra build permission when transformed',()=>{
 const {game}=fixture();game.room.currentCharacter='3_2';game.room.buildDistricts=0;game.state.players[0].action=null;
 game.room.playerDistricts[1]=[district('church')];hand(game,[{...district('mirror_hall'),wizard:true}]);
 game.slotEventHandlers['build-mirror'](0,0,1,0);assert.equal(game.room.playerDistricts[0][0].type,'church');assert.equal(game.room.buildDistricts,0);
});

test('district actions cannot interrupt the bewitched resource handover',()=>{
 const {game}=fixture();game.room.playerDistricts[0]=[district('architects_workshop'),district('divination_tower')];hand(game,[district('manor')]);
 game.room.witched=game.room.currentCharacter;game.room.witchedstate=2;game.room.buildDistricts=-1;
 game.slotEventHandlers['architects-workshop-action'](0,0);game.slotEventHandlers['divination-tower-action'](0,1);
 assert.equal(game.room.playerGold[0],20);assert.equal(game.room.phase,2);assert.equal(game.state.players[0].hand[0].buildDiscount,undefined);
});

test('alternative payments build the selected hand instance with its own discount',()=>{
 const {game}=fixture();hand(game,[district('den_of_thieves'),{...district('den_of_thieves'),buildDiscount:4},district('manor')]);
 game.slotEventHandlers['build-den-of-thieves'](0,[2],1);
 assert.equal(game.room.playerGold[0],19);assert.equal(game.room.playerDistricts[0][0].buildDiscount,4);
 assert.equal(game.state.players[0].hand[0].buildDiscount,undefined);
 game.room.playerDistricts[0]=[district('manor')];hand(game,[district('necropolis'),{...district('necropolis'),buildDiscount:3}]);
 game.slotEventHandlers['build-necropolis'](0,0,1);
 assert.equal(game.room.playerDistricts[0][0].buildDiscount,3);assert.equal(game.state.players[0].hand[0].buildDiscount,undefined);
});

test('destroying the last pending Chamber with the Arsenal allows construction next round, including after restore', () => {
    const {game} = fixture();
    game.room.playerDistricts[0] = [district('judicial_chamber'), district('arsenal')];
    game.slotEventHandlers['judicial-chamber-action'](0, 0);
    game.slotEventHandlers['arsenal-destroy'](0, 0, 0, 1);
    assert.deepEqual(game.room.buildingBanSources, []);
    const restored = fixture().game;
    restored.setSnapshot(JSON.parse(JSON.stringify(game.getSnapshot())));
    assert.equal(restored.room.nextRoundBuildingBan, false);
    restored.room.tookResource = true;
    restored.slotEventHandlers['end-turn'](0);
    assert.equal(restored.room.roundNumber, 3);
    assert.equal(restored.room.buildingBan, false);
    while (restored.room.phase === 1)
        restored.slotEventHandlers['take-character'](restored.room.currentPlayer, 0);
    const builder = restored.room.currentPlayer;
    restored.state.players[builder].hand = [district('temple')];
    restored.room.playerHand[builder] = 1;
    restored.slotEventHandlers.build(builder, 0);
    assert.equal(restored.room.playerDistricts[builder][0].type, 'temple');
});

test('a Warlord who acts later in the same round can cancel a different character’s scheduled ban', () => {
    const {game} = fixture();
    game.room.currentCharacter = '7_1';
    game.state.currentIndCharacter = 7;
    game.state.characterRoles['8_1'] = 1;
    game.state.players[1].character = ['8_1'];
    game.room.playerDistricts[0] = [district('judicial_chamber')];
    game.slotEventHandlers['judicial-chamber-action'](0, 0);
    game.slotEventHandlers['take-resources'](0, 'coins');
    game.slotEventHandlers['end-turn'](0);
    assert.equal(game.room.currentCharacter, '8_1');
    assert.equal(game.room.turnId, 2);
    game.slotEventHandlers.destroy(1, 0, 0);
    assert.equal(game.room.nextRoundBuildingBan, false);
    game.slotEventHandlers['take-resources'](1, 'coins');
    game.slotEventHandlers['end-turn'](1);
    assert.equal(game.room.roundNumber, 3);
    assert.equal(game.room.buildingBan, false);
});

test('sacrificing one of two pending Chambers keeps the other ban; destroying its source next round leaves it in force', () => {
    const {game} = fixture();
    game.room.playerDistricts[0] = [district('judicial_chamber'), district('judicial_chamber')];
    game.slotEventHandlers['judicial-chamber-action'](0, 0);
    game.slotEventHandlers['judicial-chamber-action'](0, 1);
    hand(game, [district('necropolis')]);
    game.slotEventHandlers['build-necropolis'](0, 0, 0);
    assert.deepEqual(game.room.buildingBanSources, [{ownerSlot: 0, sourceSlot: 0, sourceIndex: 0, round: 3}]);
    assert.equal(game.room.nextRoundBuildingBan, true);
    game.room.tookResource = true;
    game.slotEventHandlers['end-turn'](0);
    assert.equal(game.room.roundNumber, 3);
    game.room.phase = 2;
    game.room.currentPlayer = 1;
    game.state.players[1].action = 'warlord-action';
    game.slotEventHandlers.destroy(1, 0, 0);
    assert.equal(game.room.playerDistricts[0][0].type, 'necropolis');
    assert.equal(game.room.buildingBan, true);
    assert.equal(game.room.nextRoundBuildingBan, false);
    const restored = fixture().game;
    restored.setSnapshot(JSON.parse(JSON.stringify(game.getSnapshot())));
    assert.equal(restored.room.buildingBan, true);
    assert.deepEqual(restored.room.buildingBanSources, [{ownerSlot: 0, sourceSlot: null, sourceIndex: null, round: 3}]);
});

test('restoring an old pending ban with a known destroyed source cancels it before it starts', () => {
    const {game} = fixture();
    game.room.playerDistricts[0] = [district('judicial_chamber')];
    game.slotEventHandlers['judicial-chamber-action'](0, 0);
    const snapshot = JSON.parse(JSON.stringify(game.getSnapshot()));
    snapshot.state.districtDiscard.push(snapshot.room.playerDistricts[0].pop());
    const restored = fixture().game;
    restored.setSnapshot(snapshot);
    assert.equal(restored.room.nextRoundBuildingBan, false);
    assert.deepEqual(restored.room.buildingBanSources, []);
    const rebuilt = snapshot.state.districtDiscard.pop();
    rebuilt.judicialUsed = false;
    snapshot.room.playerDistricts[1] = [rebuilt];
    restored.setSnapshot(snapshot);
    assert.equal(restored.room.nextRoundBuildingBan, false);
});

test('a legacy unattributed ban stays scheduled when a newer Chamber is activated and destroyed', () => {
    const {game} = fixture();
    const snapshot = JSON.parse(JSON.stringify(game.getSnapshot()));
    delete snapshot.state.pendingBuildingBans;
    snapshot.state.buildingBanRound = 3;
    snapshot.room.nextRoundBuildingBan = true;
    game.setSnapshot(snapshot);
    game.room.playerDistricts[0] = [district('judicial_chamber'), district('arsenal')];
    game.slotEventHandlers['judicial-chamber-action'](0, 0);
    game.slotEventHandlers['arsenal-destroy'](0, 0, 0, 1);
    assert.equal(game.room.nextRoundBuildingBan, true);
    assert.deepEqual(game.room.buildingBanSources, []);
});
test('killed Emperor cannot activate districts during the out-of-turn crown response',()=>{
 const {game}=fixture();game.room.currentCharacter='0';game.state.players[0].action='emperor-nores-action';
 game.room.playerDistricts[0]=[district('architects_workshop'),district('divination_tower'),district('judicial_chamber')];hand(game,[district('manor')]);
 game.slotEventHandlers['architects-workshop-action'](0,0);game.slotEventHandlers['divination-tower-action'](0,1);game.slotEventHandlers['judicial-chamber-action'](0,2);
 assert.equal(game.room.playerGold[0],20);assert.equal(game.room.phase,2);assert.equal(game.room.nextRoundBuildingBan,false);
});

test('Cardinal can finance the original Mirror while copying a target district',()=>{
 const {game,messages}=fixture();game.room.currentCharacter='5_3';game.state.players[0].action='cardinal-action';game.room.playerGold[0]=0;
 game.room.playerDistricts[1]=[{...district('museum'),decoration:2,exposition:[district('manor')]}];
 hand(game,[district('mirror_hall'),...Array.from({length:6},()=>district('market'))]);
 game.slotEventHandlers['cardinal-sell'](0,2,0,[1,2,3,4,5,6],1,0);
 assert.equal(game.room.playerDistricts[0][0].type,'museum');assert.equal(game.room.playerDistricts[0][0].decoration,2);
 assert.equal(game.room.playerGold[2],14);assert.equal(game.room.playerHand[2],6);assert.equal(game.room.playerHand[0],0);
 assert.deepEqual(messages.filter(message=>message.event==='state').at(-1).data.mirrorBuild,
  {slot:0,instanceId:game.room.playerDistricts[0][0].instanceId});
 assert.ok(!JSON.stringify(game.getSnapshot()).includes('mirrorBuild'));
});

test('Mirror never signals failed construction or construction without a copied effect',()=>{
 const {game,messages}=fixture();hand(game,[district('mirror_hall')]);
 game.room.playerDistricts[1]=[district('museum')];game.room.playerGold[0]=0;
 game.slotEventHandlers['build-mirror'](0,0,1,0);
 assert.equal(game.room.playerDistricts[0].length,0);
 game.room.playerGold[0]=20;game.slotEventHandlers['build-mirror'](0,0,0,0);
 game.slotEventHandlers['build-mirror'](0,0);
 assert.equal(game.room.playerDistricts[0][0].type,'mirror_hall');
 assert.ok(messages.filter(message=>message.event==='state').every(message=>!message.data.mirrorBuild));
 const cardinal=fixture();cardinal.game.room.currentCharacter='5_3';cardinal.game.state.players[0].action='cardinal-action';
 cardinal.game.room.playerGold[0]=0;cardinal.game.room.playerGold[2]=0;
 cardinal.game.room.playerDistricts[1]=[district('museum')];
 hand(cardinal.game,[district('mirror_hall'),...Array.from({length:6},()=>district('market'))]);
 cardinal.game.slotEventHandlers['cardinal-sell'](0,2,0,[1,2,3,4,5,6],1,0);
 assert.equal(cardinal.game.room.playerDistricts[0].length,0);
 assert.ok(cardinal.messages.every(message=>!message.data || !message.data.mirrorBuild));
 cardinal.game.room.playerGold[2]=20;
 cardinal.game.slotEventHandlers['cardinal-sell'](0,2,0,[1,2,3,4,5,6]);
 assert.equal(cardinal.game.room.playerDistricts[0][0].type,'mirror_hall');
 assert.ok(cardinal.messages.filter(message=>message.event==='state').every(message=>!message.data.mirrorBuild));
});
test('restored peek timeout preserves deck, discard and used source',async t=>{
 const {game}=fixture();game.room.playerDistricts[0]=[district('divination_tower')];game.state.districtDeck=[district('church'),district('manor')];game.state.districtDiscard=[district('market')];
 game.slotEventHandlers['divination-tower-action'](0,0);
 game.room.timer={kind:'main',ownerSlot:0,character:'8_1',endsAt:Date.now()-1};
 const snapshot=JSON.parse(JSON.stringify(game.getSnapshot()));const restored=fixture().game;t.after(()=>restored.clearTurnTimer());
 restored.setSnapshot(snapshot);await new Promise(resolve=>setTimeout(resolve,35));
 assert.deepEqual(restored.state.districtDeck.map(c=>c.type),['church','manor']);assert.deepEqual(restored.state.districtDiscard.map(c=>c.type),['market']);
 assert.equal(restored.room.playerHand[0],0);assert.equal(restored.room.playerDistricts[0][0].actionsUsed.divination_tower,1);
 assert.notEqual(restored.room.phase,3);
});

test('Chamber highlight follows the activated instance after transfer while preserving its initiator',()=>{
 const {game}=fixture();game.room.playerDistricts[0]=[district('judicial_chamber')];game.room.playerDistricts[1]=[district('manor')];
 game.slotEventHandlers['judicial-chamber-action'](0,0);
 const chamber=game.room.playerDistricts[0].pop();game.room.playerDistricts[1].push(chamber);
 game.updateBuildingBans();
 assert.deepEqual(game.room.buildingBanSources,[{ownerSlot:0,sourceSlot:1,sourceIndex:1,round:3}]);
 assert.equal(game.room.nextRoundBuildingBan,true);
 const restored=fixture().game;restored.setSnapshot(JSON.parse(JSON.stringify(game.getSnapshot())));
 assert.deepEqual(restored.room.buildingBanSources,game.room.buildingBanSources);
});

test('destroying and drawing a discounted district restores its full construction price',()=>{
 const {game}=fixture();const card=district('manor');
 game.room.playerDistricts[0]=[district('architects_workshop')];hand(game,[card]);
 game.slotEventHandlers['architects-workshop-action'](0,0);
 game.slotEventHandlers.build(0,0);
 assert.equal(card.buildDiscount,1);assert.equal(game.room.playerGold[0],16);
 game.state.players[0].action='warlord-action';game.slotEventHandlers.destroy(0,0,1);
 assert.equal(game.state.districtDiscard[0],card);assert.equal(card.cost,3);
 game.state.districtDeck=[];game.slotEventHandlers['take-resources'](0,'card');
 game.slotEventHandlers['take-card'](0,0);
 assert.equal(game.state.players[0].hand[0],card);
 const beforeGold=game.room.playerGold[0];game.slotEventHandlers.build(0,0);
 assert.equal(beforeGold-game.room.playerGold[0],3);
 assert.equal(card.buildDiscount,undefined);
});

test('destroying a Museum clears discounts on its building and exhibits before redrawing',()=>{
 const {game}=fixture();const museum=district('museum'),exhibit=district('manor');
 game.room.playerDistricts[0]=[district('architects_workshop')];hand(game,[museum,exhibit]);
 game.slotEventHandlers['architects-workshop-action'](0,0);game.slotEventHandlers.build(0,0);
 game.slotEventHandlers['museum-action'](0,0,1);
 assert.equal(museum.exposition[0],exhibit);assert.equal(exhibit.buildDiscount,1);
 game.state.players[0].action='warlord-action';game.slotEventHandlers.destroy(0,0,1);
 assert.ok(game.state.districtDiscard.includes(museum));assert.equal(museum.buildDiscount,undefined);
 assert.ok(game.state.districtDiscard.includes(exhibit));assert.equal(exhibit.cost,3);
 assert.equal(museum.exposition,undefined);
 game.state.districtDeck=[];game.slotEventHandlers['take-resources'](0,'card');
 game.slotEventHandlers['take-card'](0,game.state.players[0].choose.indexOf(exhibit));
 assert.equal(game.state.players[0].hand[0],exhibit);
 const beforeGold=game.room.playerGold[0];game.slotEventHandlers.build(0,0);
 assert.equal(beforeGold-game.room.playerGold[0],3);
 assert.equal(exhibit.buildDiscount,undefined);
});

test('Laboratory clears only the discarded card discount and rejects invalid or repeated uses',()=>{
 const {game}=fixture();const card=district('manor'),kept=district('church');
 game.room.playerDistricts[0]=[district('architects_workshop'),district('laboratory')];hand(game,[card,kept]);
 game.slotEventHandlers['architects-workshop-action'](0,0);
 for(const args of [[0,99,1],[0,0,0],[1,0,1]]){
  const before=JSON.stringify(game.getSnapshot());game.slotEventHandlers['laboratory-action'](...args);
  assert.equal(JSON.stringify(game.getSnapshot()),before);
 }
 game.slotEventHandlers['laboratory-action'](0,0,1);
 assert.equal(game.state.districtDiscard[0],card);assert.equal(card.cost,3);
 assert.equal(kept.buildDiscount,1);
 const afterUse=JSON.stringify(game.getSnapshot());game.slotEventHandlers['laboratory-action'](0,0,1);
 assert.equal(JSON.stringify(game.getSnapshot()),afterUse);assert.equal(kept.buildDiscount,1);
 game.state.districtDeck=[];game.slotEventHandlers['take-resources'](0,'card');
 game.slotEventHandlers['take-card'](0,0);
 assert.equal(game.state.players[0].hand[1],card);
 const beforeGold=game.room.playerGold[0];game.slotEventHandlers.build(0,1);
 assert.equal(beforeGold-game.room.playerGold[0],3);
 assert.equal(card.buildDiscount,undefined);
});

test('Scholar choices retain recycled Flea Market discounts and omit Laboratory discounts',()=>{
 for(const [source,event,expectedDiscount] of [['flea_market','flea-market-action',1],['laboratory','laboratory-action',undefined]]){
  const {game}=fixture();const card=district('manor');
  game.room.playerDistricts[0]=[district('architects_workshop'),district(source)];hand(game,[card]);
  game.slotEventHandlers['architects-workshop-action'](0,0);
  game.state.districtDeck=source==='flea_market'?[district('church')]:[];
  game.slotEventHandlers[event](0,0,1);assert.equal(game.state.districtDiscard[0],card);
  game.state.players[0].action='scholar-action';game.slotEventHandlers['scholar-action'](0);
  assert.equal(game.state.players[0].choose[0],card);
  assert.equal(game.state.players[0].choose[0].buildDiscount,expectedDiscount);
  assert.equal(game.state.districtDiscard.length,0);
 }
});

test('Tower previews retain discounts after the Magician recycles discarded cards',()=>{
 const {game}=fixture();const cards=['manor','temple','market'].map(district);
 game.room.playerDistricts[0]=[district('architects_workshop'),district('divination_tower')];hand(game,cards.slice());
 game.slotEventHandlers['architects-workshop-action'](0,0);
 game.state.districtDeck=[district('church')];game.state.players[0].action='magician-action';
 game.slotEventHandlers['exchange-hand'](0,0,[0,1,2]);
 assert.equal(game.state.districtDiscard.length,0);assert.equal(game.state.districtDeck.length,1);
 const remaining=game.state.districtDeck[0];assert.ok(cards.includes(remaining));assert.equal(remaining.buildDiscount,1);
 game.slotEventHandlers['divination-tower-action'](0,1);
 assert.equal(game.state.players[0].choose[0].buildDiscount,1);
 assert.equal(game.state.players[0].choose[0].type,remaining.type);
 assert.equal(game.state.districtDeck[0],remaining);
});
test('Den payment clears discounts only on cards actually discarded after a successful build',()=>{
 const {game,messages}=fixture();const paid=district('manor'),paidSecond=district('church'),kept=district('temple');
 paid.buildDiscount=1;paidSecond.buildDiscount=2;kept.buildDiscount=3;
 const den={...district('den_of_thieves'),buildDiscount:4};
 hand(game,[paid,den,paidSecond,kept]);game.room.playerGold[0]=0;
 for(const indexes of [[0,0],[0,1],[0,99]]){
  const before=JSON.stringify(game.getSnapshot());game.slotEventHandlers['build-den-of-thieves'](0,indexes,1);
  assert.equal(JSON.stringify(game.getSnapshot()),before);
 }
 game.room.buildDistricts=0;
 const blocked=JSON.stringify(game.getSnapshot());game.slotEventHandlers['build-den-of-thieves'](0,[0,2,3],1);
 assert.equal(JSON.stringify(game.getSnapshot()),blocked);
 game.room.buildDistricts=5;game.slotEventHandlers['build-den-of-thieves'](0,[0,2,3],1);
 assert.equal(game.room.playerDistricts[0][0],den);assert.equal(den.buildDiscount,4);
 assert.deepEqual(game.state.districtDiscard,[paid,paidSecond]);
 assert.deepEqual(districtReceipts(messages).map(r=>[r.district,r.gold,r.cards]),[['den_of_thieves',0,-2]]);
 assert.equal(paid.buildDiscount,undefined);assert.equal(paidSecond.buildDiscount,undefined);
 assert.equal(game.state.players[0].hand[0],kept);assert.equal(kept.buildDiscount,3);
 assert.equal(game.room.playerGold[0],0);
 game.state.districtDeck=[];game.room.playerGold[0]=10;
 game.slotEventHandlers['take-resources'](0,'card');
 game.slotEventHandlers['take-card'](0,game.state.players[0].choose.indexOf(paid));
 const beforeGold=game.room.playerGold[0];game.slotEventHandlers.build(0,1);
 assert.equal(beforeGold-game.room.playerGold[0],3);
});

test('Old Chest pays its owner once for a successful Warlord destruction and updates Imperial Treasury', () => {
    const {game, messages} = fixture();
    const chestId = 'district-42';
    const chest = {...district('old_chest'), instanceId: chestId};
    const treasury = district('imperial_treasury');
    game.room.playerDistricts[1] = [chest, treasury];
    game.state.players[0].action = 'warlord-action';
    game.state.characterRoles['5_1'] = 1;
    game.userEvent('host', 'destroy', [1, 0]);
    assert.equal(game.room.playerGold[1], 20);
    assert.equal(game.room.playerDistricts[1][0], chest);

    delete game.state.characterRoles['5_1'];
    game.userEvent('host', 'destroy', [1, 0]);
    game.userEvent('host', 'destroy', [1, 0]);
    assert.equal(game.room.playerGold[1], 23);
    assert.equal(game.room.playerGold[0], 20);
    assert.deepEqual(game.room.playerDistricts[1], [treasury]);
    assert.deepEqual(game.state.districtDiscard, [chest]);
    assert.equal(game.room.playerScore[1], treasury.cost + 23);
    assert.deepEqual(districtReceipts(messages), [{slot: 1, character: null, district: "old_chest",
        sourceId: chestId, removedIndex: 0, gold: 3, cards: 0}]);
});

test('Old Chest pays its new owner when an Arsenal destroys it after a Marshal seizure', () => {
    const {game} = fixture();
    const chest = district('old_chest');
    const arsenal = district('arsenal');
    game.room.playerDistricts[1] = [chest, arsenal];
    game.state.players[0].action = 'marshal-action';
    game.userEvent('host', 'seize-district', [1, 0]);
    assert.equal(game.room.playerDistricts[0][0], chest);
    assert.equal(game.room.playerGold[0], 19);
    assert.equal(game.room.playerGold[1], 21);

    game.room.currentPlayer = 1;
    game.userEvent('player-1', 'arsenal-destroy', [0, 0, 0]);
    assert.equal(game.room.playerGold[0], 22);
    assert.equal(game.room.playerGold[1], 21);
    assert.deepEqual(game.state.districtDiscard, [chest, arsenal]);
});

test('Old Chest costs one to build and pays three when sacrificed for Necropolis', () => {
    const {game} = fixture();
    const chest = district('old_chest');
    const necropolis = district('necropolis');
    hand(game, [chest, necropolis]);
    game.userEvent('host', 'build', [0]);
    assert.equal(game.room.playerGold[0], 19);
    assert.equal(game.room.playerScore[0], 1);
    game.userEvent('host', 'build-necropolis', [0, 0]);
    assert.equal(game.room.playerGold[0], 22);
    assert.deepEqual(game.room.playerDistricts[0], [necropolis]);
    assert.deepEqual(game.state.districtDiscard, [chest]);
});

test('Old Chest in hand or in a destroyed Museum gives no destruction reward', () => {
    const {game} = fixture();
    const chest = district('old_chest');
    game.room.playerDistricts[0] = [district('flea_market'), district('museum')];
    hand(game, [chest]);
    game.state.districtDeck = [];
    game.userEvent('host', 'flea-market-action', [0, 0]);
    assert.equal(game.room.playerGold[0], 20);
    assert.equal(game.state.players[0].hand[0], chest);
    game.userEvent('host', 'museum-action', [0, 1]);
    assert.deepEqual(game.room.playerDistricts[0][1].exposition, [chest]);
    game.state.players[0].action = 'warlord-action';
    game.userEvent('host', 'destroy', [0, 1]);
    assert.equal(game.room.playerGold[0], 17);
    assert.equal(game.state.districtDiscard[0], chest);
});

test('income feedback names the contributing instances and actual payout once, including mixed and reduced receipts', () => {
    for (const [role, city, requestedCards, expected] of [
        ['4_4', ['manor', 'sloboda', 'school_of_magic', 'tavern'], 2, [2, 1, 0]],
        ['5_4', ['temple', 'papal_residence', 'school_of_magic', 'manor'], null, [8, 0, 0]],
        ['6_4', ['market', 'exchange', 'school_of_magic', 'church'], null, [0, 0, 4]],
        ['8_1', ['citadel', 'prison', 'school_of_magic', 'market'], null, [4, 0, 0]],
        ['6_1', ['tavern','market','school_of_magic','temple'], null, [2, 0, 0]]
    ]) {
        const {game, messages} = fixture();
        Object.assign(game.room, {currentCharacter: role, incomeAction: true});
        if (role === '6_1') { game.room.banditShareSlot = 0; game.state.banditRecipient = 1; }
        if (role === '8_1') { game.room.witched = role; game.room.witchedstate = 1; }
        game.room.playerDistricts[0] = city.map(district);
        game.state.districtDeck = [district('castle')]; // Vizier can only actually draw one of the two requested.
        game.state.districtDiscard = [];
        const args = requestedCards == null ? ['take-income', [1]] : ['mixed-income', [requestedCards, 1]];
        game.userEvent('host', ...args);
        game.userEvent('host', ...args);
        const events = messages.filter(m => m.event === 'state' && m.data.districtIncome);
        assert.equal(events.length, 1);
        assert.ok(events[0].target.has('spectator'));
        const effect = events[0].data.districtIncome;
        assert.equal(effect.slot, 0);
        assert.equal(effect.character, role === '8_1' ? '1_2' : role);
        assert.equal(effect.turnId, 1);
        assert.equal(effect.color, Number(role[0]));
        assert.deepEqual(effect.sources, game.room.playerDistricts[0].slice(0, 3).map(card => card.instanceId));
        assert.equal(new Set(effect.sources).size, 3);
        assert.deepEqual([effect.gold, effect.cards, effect.points], expected);
        assert.doesNotMatch(JSON.stringify(effect), /castle/);
        assert.equal(game.getSnapshot().room.districtIncome, undefined);
    }
});

test('ordinary resource feedback reports only the actual payout, on the receiving character before any handoff', () => {
    for (const [choice, city, taxed, handoff, gold, cards] of [
        ['coins', [], false, null, 2, 0],
        ['coins', ['gold_mine'], true, 'witch', 2, 0],
        ['card', ['observatory'], false, 'witch', 0, 1],
        ['card', ['library'], false, 'blackmail', 0, 2],
        ['card', ['library', 'observatory'], true, null, 0, 2]
    ]) {
        const {game, messages} = fixture();
        const role = game.room.currentCharacter;
        game.room.playerDistricts[0] = city.map(district);
        game.state.districtDeck = ['castle', 'harbor', 'market'].map(district);
        game.state.districtDiscard = [];
        if (taxed) {
            game.room.banditShareSlot = 0;
            game.state.banditRecipient = 2;
        }
        if (handoff === 'witch') {
            game.room.witched = role;
            game.room.witchedstate = 2;
            game.state.characterRoles['1_2'] = 1;
        }
        if (handoff === 'blackmail') game.room.blackmailed = [role];
        const payouts = () => messages.filter(message => message.event === 'state' && message.data.resourceGain);
        game.userEvent('host', 'take-resources', [choice]);
        if (choice === 'card' && !city.includes('library')) {
            assert.equal(game.room.phase, 3);
            assert.equal(payouts().length, 0);
            for (const index of [-1, 99, '0']) game.userEvent('host', 'take-card', [index]);
            assert.equal(game.room.playerHand[0], 0);
            assert.equal(payouts().length, 0);
            game.userEvent('host', 'take-card', [1]);
        }
        game.userEvent('host', 'take-resources', [choice]);
        assert.equal(payouts().length, 1);
        assert.deepEqual(payouts()[0].data.resourceGain, {slot: 0, character: role, turnId: 1, gold, cards});
        assert.ok(payouts()[0].target.has('spectator'));
        assert.equal(game.getSnapshot().room.resourceGain, undefined);
        if (handoff === 'witch') assert.equal(payouts()[0].data.currentPlayer, 1);
    }
});

test("Spy shows only the resources actually gained on inspection, including on the Witch's portrait", () => {
    for (const [targetGold, deckSize, kind, witched, gold, cards] of [
        [1, 2, 4, false, 1, 2], [0, 1, 4, true, 0, 1], [5, 0, 4, false, 3, 0], [5, 3, 6, false, 0, 0]
    ]) {
        const {game, messages} = fixture();
        game.room.currentCharacter = "2_3";
        if (witched) Object.assign(game.room, {witched: "2_3", witchedstate: 1});
        game.state.players[0].action = "spy-action";
        game.state.players[1].hand = ["manor", "castle", "palace"].map(district);
        game.room.playerHand[1] = 3;
        game.room.playerGold[1] = targetGold;
        game.state.districtDeck = Array.from({length: deckSize}, () => district("temple"));
        game.state.districtDiscard = [];
        game.userEvent("host", "spy-choose-player", [1, kind]);
        assert.equal(game.room.phase, 3);
        game.userEvent("host", "spy-cards-end", []);
        const looks = messages.filter(m => m.event === "state").flatMap(m => m.data.roleEffects || []);
        assert.deepEqual(looks.map(e => [e.type, e.slot, e.character]), [["spy-look", 0, witched ? "1_2" : "2_3"]]);
        const gains = messages.filter(m => m.event === "state" && m.data.payoutReceipts?.some(r => r.role === "2_3"));
        assert.equal(gains.length, 1);
        assert.equal(gains[0].data.phase, 3);
        assert.ok(gains[0].target.has("spectator"));
        assert.deepEqual(gains[0].data.payoutReceipts, [{slot: 0, character: witched ? "1_2" : "2_3", role: "2_3", gold, cards}]);
        assert.equal(game.room.playerHand[0], cards);
        assert.equal(game.room.playerGold[1], targetGold - gold);
        assert.equal(game.getSnapshot().room.payoutReceipts, undefined);
    }
});

test('a Witch handoff shows the ordinary resource and the retained role bonus on their respective portraits', () => {
    for (const [role, deck, gold, cards] of [
        ['6_1', [], 1, 0], ['6_4', [], 1, 0], ['7_1', ['market', 'temple'], 0, 1], ['7_1', [], 0, 0]
    ]) {
        const {game, messages} = fixture();
        Object.assign(game.room, {currentCharacter: role, witched: role, witchedstate: 2, banditMarks: {share: role}});
        game.state.characterRoles['1_2'] = 1;
        game.state.banditRecipient = 2;
        game.state.districtDeck = deck.map(district);
        game.state.districtDiscard = [];
        game.userEvent('host', 'take-resources', ['coins']);
        const receipt = messages.find(m => m.event === 'state' && m.data.resourceGain);
        assert.deepEqual(receipt.data.resourceGain, {slot: 0, character: role, turnId: 1, gold: 2, cards: 0});
        const expected = gold || cards ? {slot: 1, turnId: 1, character: '1_2', role, gold, cards} : undefined;
        assert.deepEqual(receipt.data.abilityGain, expected);
        assert.equal(game.getSnapshot().room.abilityGain, undefined);
    }
});

test("each Fountain of Fortune discounts one physical hand card privately and stacks with the Workshop", t => {
    const {game, messages} = fixture();
    const first = district("manor"), last = district("manor");
    hand(game, [first, last]);
    game.room.playerDistricts[0] = ["architects_workshop", "masons_guild", "masons_guild"].map(district);
    game.room.playerGold[0] = 1;
    game.userEvent("host", "architects-workshop-action", [0]);
    assert.equal(first.buildDiscount, undefined);
    game.room.playerGold[0] = 2;
    game.userEvent("host", "architects-workshop-action", [0]);
    assert.equal(game.room.playerGold[0], 0);
    assert.equal(first.buildDiscount, 1);
    game.room.tookResource = true;
    messages.length = 0;
    t.mock.method(Math, "random", () => .99);
    game.userEvent("host", "end-turn", []);
    assert.equal(first.buildDiscount, 1);
    assert.equal(last.buildDiscount, 3);
    assert.equal(last.cost, 3);
    assert.equal(require("../public/setup").getBuildCost([], last), 0);
    const effects = districtReceipts(messages).filter(effect => effect.district === "masons_guild");
    assert.equal(new Set(effects.map(effect => effect.sourceId)).size, 2);
    for (const m of messages.filter(m => m.event === "state"))
        assert.doesNotMatch(JSON.stringify(m.data), /buildDiscount/);
    const restored = playingRoom().game;
    restored.setSnapshot(JSON.parse(JSON.stringify(game.getSnapshot())));
    assert.deepEqual(restored.state.players[0].hand.map(card => card.buildDiscount), [1, 3]);
});

test("the Fountain skips an empty hand before the Park draws regardless of city order", () => {
    for (const types of [["park", "masons_guild"], ["masons_guild", "park"]]) {
        const {game, messages} = fixture();
        game.room.playerDistricts[0] = types.map(district);
        game.room.tookResource = true;
        game.userEvent("host", "end-turn", []);
        assert.equal(game.state.players[0].hand.length, 2);
        assert.ok(game.state.players[0].hand.every(card => !card.buildDiscount));
        assert.deepEqual(districtReceipts(messages).map(r => r.district), ["park"]);
    }
});
