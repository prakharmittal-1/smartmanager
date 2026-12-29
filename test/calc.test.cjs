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
// one order of 1,000 boxes, followed to the end: a full ledger
const K={id:'k',item:'a',qty:1000,date:'2026-12-24'};
const D=[{date:'2026-12-24',e:{k:{made:700,wt:225,used:600,boxes:400,wip:170,out:0,t1:'09:00',t2:'12:45'}}},{date:'2026-12-25',e:{k:{made:380,wt:225,used:300,boxes:380,wip:60,out:500}}},{date:'2026-12-27',e:{k:{out:200}}},{date:'2026-12-28',e:{k:{used:180,boxes:220,wip:0,out:300}}}];
let b=C.book(it,[K],D),t=b.orders.get('k'),R=t.rows;
A.deepEqual(R.map(r=>[r.s0,r.made,r.used,r.s1]),[[0,700,600,100],[100,380,300,180],[180,0,0,180],[180,0,180,0]]);
A.deepEqual(R.map(r=>[r.wip0,r.wip1]),[[0,170],[170,60],[60,60],[60,0]]);
A.deepEqual(R.map(r=>[r.b0,r.boxes,r.out,r.b1]),[[0,400,0,400],[400,380,500,280],[280,0,200,80],[80,220,300,0]]);
A.deepEqual(R.map(r=>[r.make0,r.make1]),[[1000,600],[600,220],[220,220],[220,0]]);A.deepEqual(R.map(r=>[r.send0,r.send1]),[[1000,1000],[1000,500],[500,300],[300,0]]);
let T=C.total(R);A.equal(T.made,T.boxes+T.waste+t.leftS);A.equal(T.boxes,1000);A.equal(T.out,1000);A.equal(T.waste,80);near(T.wasteKg+T.heavyKg,T.lossKg,1e-9);
A.equal(C.finished(t),'2026-12-28');A.ok(C.runningOn(t,'2026-12-26')&&C.runningOn(t,'2026-12-28')&&!C.runningOn(t,'2026-12-29')&&!C.runningOn(t,'2026-12-23'));
// the item's own opening stock stays out of the order until the order is short of sheets
const it5={...it,s0:50,b0:30};b=C.book(it5,[K],[{date:'2026-12-24',e:{k:{made:100,wt:225,used:120,boxes:115,out:0}}}]);t=b.orders.get('k');
A.deepEqual([t.rows[0].s0,t.rows[0].fs,t.rows[0].s1,b.free.s,b.free.b,b.s,b.b],[0,20,0,30,30,30,145]);
b=C.book(it5,[K],[{date:'2026-12-24',e:{k:{made:100,wt:225,used:100,boxes:95,out:120}}}]);t=b.orders.get('k');A.deepEqual([t.rows[0].fb,t.rows[0].b1,b.free.b,t.rows[0].make1],[25,0,5,880]);
// left-over of a finished order goes to free stock, and the next order of the item uses it
const K2={id:'k2',item:'a',qty:500,date:'2026-12-28'};b=C.book(it,[K,K2],[{date:'2026-12-24',e:{k:{made:1120,wt:225,used:1080,boxes:1010,out:1000}}}]);t=b.orders.get('k');
A.deepEqual([t.leftS,t.leftB,b.free.s,b.free.b,t.s,t.b],[40,10,40,10,0,0]);let N=C.needs(b);A.deepEqual([N.get('k2').pending,N.get('k2').toMake,N.get('k2').sheets,N.get('k2').short],[500,490,539,499]);A.equal(N.get('k').open,false);
A.equal(C.needs(C.book(it,[K],[])).get('k').short,1100);
// two running orders of one item never mix their stock
b=C.book(it,[K,{...K2,date:'2026-12-24'}],[{date:'2026-12-24',e:{k:{made:300,wt:200,used:100,boxes:95},k2:{made:100,wt:240,used:100,boxes:90,out:50}}}]);A.deepEqual([b.orders.get('k').s,b.orders.get('k2').s,b.orders.get('k2').b,b.s,b.b],[200,0,40,200,135]);
// closing by hand
b=C.book(it,[{...K,done:'2026-12-26'}],[{date:'2026-12-24',e:{k:{made:300,wt:225,used:200,boxes:190,out:100}}}]);A.deepEqual([C.finished(b.orders.get('k')),b.free.s,b.free.b],['2026-12-26',100,90]);
const o1={id:'o1',item:'a',qty:5000,date:'2026-12-24'},o2={id:'o2',item:'a',qty:1000,date:'2026-12-26'};
// checks
const ck=(v,d=[],date='2026-12-28',O=[o1],id='o1')=>C.check(it,O,d,date,id,{made:null,wt:null,used:null,boxes:null,wip:null,out:null,t1:'',t2:'',...v}),E=r=>r.errors.map(e=>e.f),W=r=>r.warns.length;
A.deepEqual(E(ck({})),['made']);A.deepEqual(E(ck({made:100})),['wt']);A.deepEqual(E(ck({made:100,wt:0.4})),['wt']);A.deepEqual(E(ck({made:-1,wt:225})),['made']);
A.deepEqual(E(ck({made:100,wt:225,used:120,boxes:100})),['used']);A.deepEqual(E(ck({made:100,wt:225,used:50})),['boxes']);A.deepEqual(E(ck({made:100,wt:225,used:50,boxes:51})),['boxes']);
A.deepEqual(E(ck({made:100,wt:225,boxes:51})),['used']);A.deepEqual(E(ck({out:1})),['out']);A.deepEqual(E(ck({made:100,wt:225,t1:'09:00'})),['t2']);A.deepEqual(E(ck({made:100,wt:225,t1:'09:00',t2:'09:00'})),['t2']);
A.deepEqual(E(ck({made:100,wt:225,used:100,boxes:60,wip:50})),['boxes']);A.deepEqual(E(ck({made:100,wt:225,used:100,boxes:0,wip:150})),['wip']);
let ok=ck({made:100,wt:225,used:100,boxes:0,wip:100});A.equal(E(ok).length+W(ok),0);
A.equal(W(ck({made:100,wt:225,used:100,boxes:0})),1);A.equal(W(ck({made:110,wt:225,used:110,boxes:100})),0);A.equal(W(ck({made:111,wt:225,used:111,boxes:100})),1);A.equal(W(ck({made:100,wt:250})),1);
const open=[{date:'2026-12-27',e:{o1:{made:500,wt:225,used:500,boxes:300,wip:180}}}];
A.deepEqual(E(ck({boxes:170},open)),['wip']);let fin=ck({boxes:170,wip:0},open);A.equal(E(fin).length,0);A.equal(fin.row.waste,10);
A.equal(ck({out:100},open).row.wip1,180);                        // a dispatch-only day leaves unfinished sheets alone
A.match(ck({made:500,wt:225,used:500,boxes:300,wip:0},[...open,{date:'2026-12-28',e:{o1:{boxes:170,wip:0}}}],'2026-12-27').errors[0].m,/does not fit the entry of 2026-12-28/);
A.match(ck({made:500,wt:225,used:500,boxes:300,wip:180,out:300},[...open,{date:'2026-12-28',e:{o1:{out:300}}}],'2026-12-27').errors[0].m,/below zero on 2026-12-28/);
// count: missing boxes come off the running order, extra sheets go to free stock
let c=C.book(it,[o1],[...open,{date:'2026-12-28',c:{a:{s:5,b:290}}}]);A.equal(c.rows[1].db,-10);A.equal(c.rows[1].ds,5);A.equal(c.b,290);A.equal(c.orders.get('o1').b,290);A.equal(c.free.s,5);A.equal(c.orders.get('o1').rows[1].b1,290);
let x=C.split(1000,1150,10);near(x.normal,100,1e-6);near(x.extra,50,1e-6);
// random runs: nothing is lost between opening and closing, for the item and for each order
let seed=7;const rnd=m=>(seed=(seed*1103515245+12345)%2147483648)%m;const it9={...it,s0:120,b0:80},Q=[{...o1,qty:500,date:'2026-11-01'},{...o2,qty:260,date:'2026-11-02'}];let ends=0,draws=0;
for(let k=0;k<500;k++){const ds=[];let bk;for(let i=1;i<=9;i++){const date='2026-11-0'+i,day={date,e:{}};for(const o of Q){if(rnd(3)==0||o.date>date)continue;const v={made:rnd(400),wt:200+rnd(50),used:rnd(400),boxes:rnd(300),wip:rnd(3)?0:rnd(120),out:rnd(300),t1:'',t2:''};if(!C.check(it9,Q,[...ds,day],date,o.id,v).errors.length)day.e[o.id]=v}ds.push(day)}
 bk=C.book(it9,Q,ds);const w=[...bk.orders.values()].reduce((a,q)=>a+q.wip,0),t=C.total(bk.rows);A.equal(120+t.made,bk.s+w+t.boxes+t.waste);A.equal(80+t.boxes,bk.b+t.out);A.ok(bk.free.s>=0&&bk.free.b>=0);
 for(const q of bk.orders.values()){const z=C.total(q.rows);if(q.end)ends++;draws+=q.fs+q.fb;A.equal(z.made+q.fs,z.used+q.s+q.leftS);A.equal(z.used,z.boxes+z.waste+q.wip);A.equal(z.boxes+q.fb,z.out+q.b+q.leftB);for(let i=1;i<q.rows.length;i++){const p=q.rows[i-1],r=q.rows[i];A.equal(r.wip0,p.wip1);A.equal(r.send0,p.send1);A.equal(r.make0,p.make1);if(!q.end||p.date<q.end){A.equal(r.s0,p.s1);A.equal(r.b0,p.b1)}}}}
A.ok(ends>50&&draws>1000,ends+' '+draws);console.log('all calculation tests pass; 500 random runs tally for the item and for every order ('+ends+' finished orders)');
