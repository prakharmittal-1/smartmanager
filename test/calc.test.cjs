// The box calculations and ledgers, checked against hand-worked examples and 500 random runs.
const C=require('../public/calc.js'),A=require('assert'),near=(a,b,t=0.05)=>A(Math.abs(a-b)<=t,`${a} vs ${b}`);
const it={id:'a',...C.sheetSize(10,10,10),g1:120,g2:120,g3:120,s0:0,b0:0};
A.deepEqual(C.sheetSize(10,10,10),{w:20,l:41.5});near(C.sheetWeight(it),224.9);near(C.sheetWeight({...it,g1:140,g2:100,g3:120}),219.55);
// the owner's two examples, typed in sut: 80 x 80 x 80 and 83 x 64 x 52
for(const [box,sheet] of [[[80,80,80],[160,332]],[[83,64,52],[116,306]]]){const z=C.sheetSize(...box.map(v=>v/8));A.deepEqual([z.w*8,z.l*8],sheet);}
// sizes are typed as inch.sut: the digit after the point is sut, never a decimal
for(const [t,v] of [['16.2',16.25],['16',16],['16.0',16],['16.',16],['.5',0.625],['१६.२',16.25],['',null]])A.strictEqual(C.readSize(t),v,t);
for(const t of ['16.8','16.9','16.25','16,2','.','-1','abc','1.2.3'])A.ok(Number.isNaN(C.readSize(t)),t);
for(let s=1;s<800;s++)A.strictEqual(C.readSize(C.showSize(s/8))*8,s);
A.equal(C.showSize(41.5),'41.4');A.equal(C.showSize(20),'20.0');A.equal(C.showSize(10.2),'81.6 sut');
for(const g of [85,100,105,120,140])near(C.sheetWeight({...it,g1:g,g2:g,g3:g})/1000,20*41.5*3.5*g/1550000,1e-12);
A.equal(C.mins('09:20','13:05'),225);A.equal(C.mins('23:20','00:10'),50);A.equal(C.mins('','10:00'),null);
// one order of 1,000 boxes, followed to the end: a full ledger. Only sheets, boxes, spoiled sheets and boxes sent are typed
const K={id:'k',item:'a',qty:1000,date:'2026-12-24'};
const D=[{date:'2026-12-24',e:{k:{made:700,wt:225,boxes:400,bad:30,out:0,t1:'09:00',t2:'12:45'}}},{date:'2026-12-25',e:{k:{made:380,wt:225,boxes:380,bad:30,out:500}}},{date:'2026-12-27',e:{k:{out:200}}},{date:'2026-12-28',e:{k:{boxes:220,bad:20,out:300}}}];
let b=C.book(it,[K],D),t=b.orders.get('k'),R=t.rows;
A.deepEqual(R.map(r=>[r.s0,r.made,r.boxes,r.waste,r.s1]),[[0,700,400,30,270],[270,380,380,30,240],[240,0,0,0,240],[240,0,220,20,0]]);
A.deepEqual(R.map(r=>[r.b0,r.boxes,r.out,r.b1]),[[0,400,0,400],[400,380,500,280],[280,0,200,80],[80,220,300,0]]);
A.deepEqual(R.map(r=>[r.make0,r.make1]),[[1000,600],[600,220],[220,220],[220,0]]);A.deepEqual(R.map(r=>[r.send0,r.send1]),[[1000,1000],[1000,500],[500,300],[300,0]]);
let T=C.total(R);near(T.madeKg,R.reduce((a,r)=>a+r.made*225,0)/1000,1e-6);near(T.boxKg,T.boxes*.213,1e-6);near(T.outKg,T.out*.213,1e-6);A.equal(T.made,T.boxes+T.waste+t.leftS);A.equal(T.waste,80);near(T.scrapKg*1000,80*225,1e-6);near(T.wasteKg+T.heavyKg,T.lossKg,1e-9);
A.equal(C.finished(t),'2026-12-28');A.ok(C.runningOn(t,'2026-12-26')&&C.runningOn(t,'2026-12-28')&&!C.runningOn(t,'2026-12-29')&&!C.runningOn(t,'2026-12-23'));
// entries saved before 30 Dec 2026 have sheets used and still in process. They give the same boxes and the same waste, and the sheets in process count as sheets of the order
const old=[{date:'2026-12-24',e:{k:{made:700,wt:225,used:600,boxes:400,wip:170,out:0}}},{date:'2026-12-25',e:{k:{made:380,wt:225,used:300,boxes:380,wip:60,out:500}}},{date:'2026-12-27',e:{k:{out:200}}},{date:'2026-12-28',e:{k:{used:180,boxes:220,wip:0,out:300}}}];
A.deepEqual(C.book(it,[K],old).orders.get('k').rows.map(r=>[r.s1,r.b1,r.waste]),R.map(r=>[r.s1,r.b1,r.waste]));
A.deepEqual(C.book(it,[K],[old[0],D[1]]).orders.get('k').rows.map(r=>[r.s1,r.waste]),[[270,30],[240,30]]);
A.equal(C.book(it,[K],[{date:'2026-12-24',e:{k:{...old[0].e.k,boxes:560,bad:0}}}]).orders.get('k').s,140); // corrected: the typed spoiled sheets count, not the old numbers
// old stock never moves into an order by itself, only when the owner adds it
const it5={...it,s0:50,b0:30},day=[{date:'2026-12-24',e:{k:{made:100,wt:225,boxes:95,bad:5,out:110}}}];
b=C.book(it5,[K],day);A.deepEqual(C.problem(b),{date:'2026-12-24',order:'k',kind:'b'});A.deepEqual([b.free.s,b.free.b],[50,30]);
const take=(o,...L)=>({...o,take:Object.fromEntries(L.map(([date,s,x],i)=>['t'+i,{date,s,b:x}]))});
b=C.book(it5,[take(K,['2026-12-24',10,25])],day);t=b.orders.get('k');A.equal(C.problem(b),null);A.deepEqual([t.s,t.b,b.free.s,b.free.b,t.rows[0].make1,b.s,b.b],[10,10,40,5,880,50,15]);
A.equal(C.problem(C.book(it5,[take(K,['2026-12-24',0,31])],[])).kind,'old');A.equal(C.problem(C.book(it5,[{...take(K,['2026-12-24',0,31]),take:{t0:null}}],[])),null);
A.deepEqual(C.oldStock(C.book(it5,[take(K,['2026-12-26',20,25])],[]),'2026-12-24'),{s:30,b:5}); // what is promised on a later day cannot be added twice
// old stock used in the day's entry does the same as old stock added on the order
const use=(os,ob,out=110)=>[{date:'2026-12-24',e:{k:{...day[0].e.k,out,os,ob}}}];
{const a=C.book(it5,[take(K,['2026-12-24',10,25])],day),z=C.book(it5,[K],use(10,25)),L=q=>[C.problem(q),q.free,q.s,q.b,q.orders.get('k').rows,C.needs(q).get('k'),C.toMakeOn(q.orders.get('k'),'2026-12-24')];A.deepEqual(L(z),L(a));}
A.equal(C.problem(C.book(it5,[K],use(0,31,0))).kind,'old');
{const W={date:'2026-12-24',e:{}},c=(v,part,D=[W])=>C.check(it5,[K],D,'2026-12-24','k',v,{},part);
 A.deepEqual(c({out:25},'sent').short,{s:0,b:25});A.equal(c({out:25},'sent').errors.length,1);A.deepEqual(c({out:25,ob:25},'sent').errors,[]);A.deepEqual(c({boxes:20,bad:5},'boxes').short,{s:25,b:0});A.deepEqual(c({boxes:20,bad:5,os:25},'boxes').errors,[]);
 A.match(c({out:31,ob:31},'sent').errors[0].m,/not enough old stock/);
 // stock used on a later day cannot be used again on an earlier one
 A.match(c({out:25,ob:25},'sent',[W,{date:'2026-12-26',e:{k:{ob:10,out:10}}}]).errors[0].m,/not enough old stock on 2026-12-26/);}
// kg: production and dispatch use the weight typed in Daily entry, old stock uses the calculated weight
{const i={...it,s0:100,b0:100},c=C.sheetWeight(i),g=c-12,e=(date,v)=>({date,e:{k:v}}),run=(...D)=>C.book(i,[K],D).orders.get('k').rows;let r;
 [r]=run(e('2026-12-24',{out:60,ob:60}));near(r.outKg,60*g/1000,1e-9); // only old boxes
 [r]=run(e('2026-12-24',{made:100,wt:300,boxes:100,bad:0,out:200,ob:100}));near(r.madeKg,30,1e-9);near(r.boxKg,28.8,1e-9);near(r.outKg,28.8+100*g/1000,1e-9); // both
 [r]=run(e('2026-12-24',{boxes:50,bad:0,os:50}));near(r.boxKg,50*g/1000,1e-9); // boxes from old sheets
 r=run(e('2026-12-24',{made:100,wt:300,boxes:100,bad:0}),e('2026-12-25',{made:50,wt:200}),e('2026-12-26',{out:100}));near(r[2].outKg,28.8,1e-9); // sent later: the weight when it was made
 const b=C.book(i,[K],[e('2026-12-24',{made:10,wt:300})]);near(C.oldKg(b).s,100*c/1000,1e-9);near(C.oldKg(b).b,100*g/1000,1e-9);}
// Manan's order: 3,000 boxes of old stock used and sent on the same day, after the day is over
{const o={id:'z',item:'a',qty:3000,date:'2026-12-31'},i={...it,b0:7084},late={...o,take:{x:{date:'2027-01-02',s:0,b:3000}}};
 A.deepEqual(C.check(i,[late],[],'2026-12-31','z',{out:3000},{},'sent').short,{s:0,b:3000});
 A.deepEqual(C.check(i,[o],[],'2026-12-31','z',{out:3000,ob:3000},{},'sent').errors,[]);const q=C.book(i,[o],[{date:'2026-12-31',e:{z:{out:3000,ob:3000}}}]);A.deepEqual([q.orders.get('z').end,q.free.b,C.total(q.rows).boxes],['2026-12-31',4084,0]);}
// the owner's example: 3,600 boxes ordered, 2,744 old boxes added, 856 left to make
b=C.book({...it,b0:2744},[take({...K,qty:3600},['2026-12-25',0,2744])],[]);A.deepEqual(C.needs(b).get('k'),{pending:3600,ready:2744,toMake:856,short:856,open:true});
// left-over of a finished order goes to old stock, and the next order gets it only when it is added
const K2={id:'k2',item:'a',qty:500,date:'2026-12-28'},big=[{date:'2026-12-24',e:{k:{made:1120,wt:225,boxes:1010,bad:70,out:1000}}}];b=C.book(it,[K,K2],big);t=b.orders.get('k');
A.deepEqual([t.leftS,t.leftB,b.free.s,b.free.b,t.s,t.b],[40,10,40,10,0,0]);A.deepEqual(C.needs(b).get('k2'),{pending:500,ready:0,toMake:500,short:500,open:true});A.equal(C.needs(b).get('k').open,false);
b=C.book(it,[K,take(K2,['2026-12-28',40,10])],big);A.deepEqual(C.needs(b).get('k2'),{pending:500,ready:10,toMake:490,short:450,open:true});A.deepEqual([b.free.s,b.free.b],[0,0]);
// two running orders of one item never mix their stock
b=C.book(it,[K,{...K2,date:'2026-12-24'}],[{date:'2026-12-24',e:{k:{made:300,wt:200,boxes:95,bad:5},k2:{made:100,wt:240,boxes:90,bad:10,out:50}}}]);A.deepEqual([b.orders.get('k').s,b.orders.get('k2').s,b.orders.get('k2').b,b.s,b.b],[200,0,40,200,135]);
// closing by hand, and opening it again
b=C.book(it,[{...K,done:'2026-12-26'}],[{date:'2026-12-24',e:{k:{made:300,wt:225,boxes:190,bad:10,out:100}}}]);A.deepEqual([C.finished(b.orders.get('k')),b.free.s,b.free.b],['2026-12-26',100,90]);
b=C.book(it,[K],[{date:'2026-12-24',e:{k:{made:300,wt:225,boxes:190,bad:10,out:100}}}]);A.deepEqual([b.orders.get('k').s,b.orders.get('k').b,b.free.b],[100,90,0]);
// wastage in grams for each GSM: the sheet as it was weighed. Different layers get their own line
const mix={...it,id:'m',g1:140,g2:105,g3:105},gs=C.byGsm([{it,rows:C.book(it,[K],D).rows},{it:mix,rows:C.book(mix,[{...K,item:'m'}],[{date:'2026-12-24',e:{k:{made:100,wt:200,boxes:80,bad:4}}}]).rows}]);
A.deepEqual(gs.map(x=>[x.gsm,x.sheets,Math.round(x.g),x.boxes]),[['120',80,18000,1000],['140 / 105 / 105',4,800,80]]);
// expected and real wastage: 12 g for each box made against the raddi of the day. A day without raddi is not compared
const wr=[{date:'2026-12-29',boxes:20933,waste:439,scrapKg:128.322},{date:'2026-12-30',boxes:1000,waste:0,scrapKg:0}];let w=C.wastage([{date:'2026-12-29'}],wr);A.equal(w.total,null);A.deepEqual(w.missing,['2026-12-30','2026-12-29']);
w=C.wastage([{date:'2026-12-29',raddi:380},{date:'2026-12-31',raddi:0}],wr);near(w.total.exp,251.196,1e-9);A.deepEqual([w.total.real,w.total.days,w.total.boxes,w.missing],[380,2,20933,['2026-12-30']]);near(1000*w.total.real/w.total.boxes,18.2);A.equal(C.wastage([{date:'2026-12-29',raddi:0}],wr,'2026-12-29','2026-12-29').list[0].real,0);
A.equal(C.needs(C.book(it,[K],[])).get('k').short,1000); // never extra sheets for wastage
// upcoming orders and the required boxes of the production sheet
{ const o={id:'u',item:it.id,qty:1000,date:'2026-12-10'},T=(days,x=o)=>C.book(it,[x],days).orders.get('u'),d1={date:'2026-12-10',e:{u:{made:500,wt:200,boxes:300,bad:0}}},d2={date:'2026-12-12',e:{u:{boxes:100,bad:0}}};
A.deepEqual(['2026-12-09','2026-12-10'].map(d=>[C.upcoming(T([]),d),C.runningOn(T([]),d)]),[[true,false],[false,true]]); A.equal(C.upcoming(T([],{...o,done:'2026-12-09'}),'2026-12-08'),false);
A.deepEqual(['2026-12-10','2026-12-11','2026-12-12','2026-12-13'].map(d=>C.toMakeOn(T([d1,d2]),d)),[1000,700,700,600]); }
// checks. Every message is in English and Hindi
const o1={id:'o1',item:'a',qty:5000,date:'2026-12-24'},o2={id:'o2',item:'a',qty:1000,date:'2026-12-26'};
const ck=(part,v,d=[],date='2026-12-28',O=[o1],id='o1',L)=>{const was=d.find(x=>x.date===date)?.e?.[id]||{},r=C.check(it,O,d,date,id,{...was,...Object.fromEntries((part==='made'?['made','wt']:C.PARTS[part]).map(f=>[f,null])),...v},L,part,i=>i.toUpperCase());for(const m of [...r.errors,...r.warns])A.match(m.hi,/[\u0900-\u097f]/);return r},E=r=>r.errors.map(e=>e.f),W=r=>r.warns.map(w=>w.m);
A.deepEqual(E(ck('made',{})),['made']);A.deepEqual(E(ck('made',{made:100})),['wt']);A.deepEqual(E(ck('made',{made:100,wt:0.4})),['wt']);A.deepEqual(E(ck('made',{made:-1,wt:225})),['made']);A.deepEqual(E(ck('made',{made:1.5,wt:225})),['made']);A.deepEqual(E(ck('made',{made:NaN,wt:225})),['made']);
A.deepEqual(E(ck('made',{made:100,wt:225,t1:'09:00'})),['t2']);A.deepEqual(E(ck('made',{made:100,wt:225,t1:'09:00',t2:'09:00'})),['t2']);A.deepEqual([E(ck('made',{made:100,wt:225})),W(ck('made',{made:100,wt:225}))],[[],[]]);
A.match(ck('boxes',{boxes:10}).errors[0].m,/Enter spoiled sheets. Type 0 if none/);A.deepEqual(E(ck('boxes',{bad:1})),['boxes']);A.deepEqual(E(ck('sent',{})),['out']);A.deepEqual(E(ck('sent',{out:1})),['out']);
const d1=[{date:'2026-12-28',e:{o1:{made:100,wt:225}}}];A.deepEqual(E(ck('boxes',{boxes:95,bad:6},d1)),['boxes']);A.deepEqual(E(ck('boxes',{boxes:95,bad:5},d1)),[]);A.equal(ck('boxes',{boxes:70,bad:5},d1).row.s1,25);
A.match(W(ck('made',{made:100,wt:250}))[0],/Weigh again/);A.match(W(ck('made',{made:5600,wt:225}))[0],/needs 5,000 more/);A.equal(W(ck('made',{made:5500,wt:225})).length,0);A.match(W(ck('made',{made:2000,wt:225,t1:'09:00',t2:'09:10'}))[0],/too fast/);
const two=[{date:'2026-12-28',e:{o2:{made:100,wt:225,t1:'14:50',t2:'17:00'}}}],same=ck('made',{made:100,wt:225,t1:'16:00',t2:'18:00'},two,'2026-12-28',[o1,o2]);A.deepEqual([E(same),W(same)],[[],['Another order, O2, has the same time. Please check.']]);A.equal(W(ck('made',{made:100,wt:225,t1:'17:00',t2:'18:00'},two,'2026-12-28',[o1,o2])).length,0);
A.match(W(ck('boxes',{boxes:1100,bad:0},[{date:'2026-12-28',e:{o2:{made:1100,wt:225}}}],'2026-12-28',[o2],'o2'))[0],/order is 1,000/);
A.match(ck('boxes',{boxes:300,bad:0},[{date:'2026-12-27',e:{o1:{made:500,wt:225,boxes:100,bad:0}}},{date:'2026-12-28',e:{o1:{boxes:300,bad:0}}}],'2026-12-27').errors[0].m,/does not fit the entry of 2026-12-28/);
A.deepEqual(E(ck('made',{made:50,wt:225},[{date:'2026-12-28',e:{o1:{made:100,wt:225,boxes:90,bad:0}}}])),['made']);
// count: missing boxes come off the running order, extra sheets go to old stock
const open=[{date:'2026-12-27',e:{o1:{made:500,wt:225,boxes:300,bad:20}}}];let c=C.book(it,[o1],[...open,{date:'2026-12-28',c:{a:{s:185,b:290}}}]);A.deepEqual([c.rows[1].db,c.rows[1].ds,c.b,c.orders.get('o1').b,c.free.s,c.orders.get('o1').rows[1].b1],[-10,5,290,290,5,290]);
// the change-over: an order that took old stock by itself gets it written down once, and every closing stays the same
const before=[{date:'2026-12-24',e:{k:{made:100,wt:225,used:120,boxes:115,out:130}}}],cv=C.convert([it5],[K],before);A.deepEqual(cv,[{id:'k',take:{'d2026-12-24':{date:'2026-12-24',s:20,b:15}}}]);
b=C.book(it5,[{...K,take:cv[0].take}],before);A.deepEqual([C.problem(b),b.free.s,b.free.b,b.orders.get('k').s,b.orders.get('k').b,b.orders.get('k').rows[0].waste],[null,30,15,0,0,5]);A.deepEqual(C.convert([it5],[{...K,take:cv[0].take}],before),[]);
// random runs: nothing is lost between opening and closing, for the item and for each order
let seed=7;const rnd=m=>(seed=(seed*1103515245+12345)%2147483648)%m,it9={...it,s0:120,b0:80};let ends=0,moved=0,inday=0;
for(let k=0;k<500;k++){let Q=[{...o1,qty:500,date:'2026-11-01'},{...o2,qty:260,date:'2026-11-02'}];const ds=[];let bk;
 for(let i=1;i<=9;i++){const date='2026-11-0'+i,day={date,e:{}};
  if(!rnd(4)){const x=rnd(2),f=C.oldStock(C.book(it9,Q,ds),date);if(Q[x].date<=date){const Q2=Q.map((o,j)=>j===x?{...o,take:{...o.take,['t'+i]:{date,s:rnd(f.s+1),b:rnd(f.b+1)}}}:o);if(!C.problem(C.book(it9,Q2,ds)))Q=Q2}}
  ds.push(day);for(const o of Q){if(o.date<=date&&!rnd(4)){const f=C.oldStock(C.book(it9,Q,ds),date),old={os:rnd(f.s+1),ob:rnd(f.b+1)};day.e[o.id]=old;if(C.problem(C.book(it9,Q,ds)))delete day.e[o.id];else inday+=old.os+old.ob}if(o.date>date)continue;for(const [p,v] of [['made',{made:rnd(400),wt:200+rnd(50)}],['boxes',{boxes:rnd(300),bad:rnd(20)}],['sent',{out:rnd(300)}]]){if(rnd(3)===0)continue;const n={...(day.e[o.id]||{}),...v};if(!C.check(it9,Q,ds,date,o.id,n,{},p).errors.length)day.e[o.id]=n}}}
 bk=C.book(it9,Q,ds);A.equal(C.problem(bk),null);const t=C.total(bk.rows);A.equal(120+t.made,bk.s+t.boxes+t.waste);A.equal(80+t.boxes,bk.b+t.out);A.ok(bk.free.s>=0&&bk.free.b>=0);
 for(const q of bk.orders.values()){const z=C.total(q.rows);if(q.end)ends++;moved+=q.fs+q.fb;A.equal(z.made+q.fs,z.boxes+z.waste+q.s+q.leftS);A.equal(z.boxes+q.fb,z.out+q.b+q.leftB);for(let i=1;i<q.rows.length;i++){const p=q.rows[i-1],r=q.rows[i];A.equal(r.send0,p.send1);A.equal(r.make0,p.make1);if(!q.end||p.date<q.end){A.equal(r.s0,p.s1);A.equal(r.b0,p.b1)}}}}
A.ok(ends>50&&moved>1000&&inday>1000,ends+' '+moved);console.log('all calculation tests pass; 500 random runs tally for the item and for every order ('+ends+' finished orders)');
