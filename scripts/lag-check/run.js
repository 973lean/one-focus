// Does any change jump back while Google catches up? Drives the real app against
// fake.js, a slow Google whose lists are 1.2s stale, and prints every state seen
// after each action: one clean step from before to after passes. A new feature
// that touches a Google task gets a line in S. One set per run, side by side:
//   NODE_PATH=$(npm root -g) xvfb-run -a node scripts/lag-check/run.js done|subs|edit|more|repeat|saved|bulk
const {_electron}=require('playwright');const fs=require('fs');const path=require('path'),ROOT=path.join(__dirname,'../..'),tag='LAG',set=process.argv[2];const cfg=fs.mkdtempSync(path.join(require('os').tmpdir(),'of-lag-'));
const n=new Date();const T=m=>{const d=new Date(n);d.setHours(0,0,0,0);return new Date(+d+m*6e4).toISOString()};const N=n.getHours()*60+n.getMinutes(),base=Math.max(0,Math.min(N-70,1000));
const P=(m,mins)=>({plan:{start:T(m),mins},goal:T(m+mins),mins});
// A1 planned last, A2 a slot already past, A3 next to it: list order is not map order. B5 is first of all.
const taskMeta={'g:A1':P(base+180,30),'g:A2':P(base+30,30),'g:A3':P(base+90,60),'g:B6':P(base,20)};
if(set==='repeat')taskMeta['g:A2'].repeat='daily';
const saved=set==='saved'?[{id:'sv',name:'Mine',items:[{id:'i1',title:'gym',at:'08:00',mins:30,steps:[{title:'warm up',mins:5},{title:'run'}]},{id:'i2',title:'mail',mins:15}],days:[],laid:{}}]:[];
for(const d of ['one-focus','One Focus']){fs.mkdirSync(`${cfg}/${d}`,{recursive:true});fs.writeFileSync(`${cfg}/${d}/state.json`,JSON.stringify({taskMeta,saved,settings:{clientId:'x',clientSecret:'y',extraLists:['B'],workHours:'allow'},google:{refreshToken:'plain:z',listId:'A',connectedAt:T(0)}}))}
const S={done:[['late start, done',async p=>{await oneFocus.start('A2');await new Promise(r=>setTimeout(r,2600));mark();await oneFocus.task('complete','A2')}],['reopen',()=>oneFocus.task('reopen','A2')],['done from idle',()=>oneFocus.task('complete','A3')]],
subs:[['sub toggle',()=>oneFocus.item('A2','toggle','A7')],['sub add',()=>oneFocus.item('A2','add',null,'s4')],['sub rename',()=>oneFocus.item('A2','rename','A8','s2x')],['sub delete',()=>oneFocus.item('A2','delete','A9')]],
repeat:[['sub tick',()=>oneFocus.item('A2','toggle','A7')],['delete this one',()=>oneFocus.task('skip','A2')],['and the next',()=>oneFocus.task('skip','A2')],['delete all',()=>oneFocus.task('delete','A2')]],
saved:[['add to a date',()=>oneFocus.saved('date','sv',{day:day(3),on:true})],['edit it',()=>oneFocus.saved('edit','sv',{item:'i1',set:{title:'gym 2',mins:45}})],['take it off',()=>oneFocus.saved('date','sv',{day:day(3),on:false})],
['repeat tomorrow',()=>oneFocus.saved('weekday','sv',{weekday:new Date(day(1)+'T12:00').getDay()})],['stop repeating',()=>oneFocus.saved('weekday','sv',{weekday:new Date(day(1)+'T12:00').getDay()})],
['plan from the pane',()=>oneFocus.plan('A5',{start:new Date(day(2)+'T10:00').toISOString(),mins:30})],['its day',()=>oneFocus.task('setDay','A5',day(4))]],
bulk:[['length',()=>oneFocus.bulk(['A1','A3','A4'],'mins',{mins:45})],['day',()=>oneFocus.bulk(['A1','A4','B6'],'day',{day:day(1)})],['one after another',()=>oneFocus.bulk(['A4','A5'],'time',{day:day(2),at:'10:00'})],['to a list',()=>oneFocus.bulk(['A1','A3'],'list',{list:'B'})],['done',()=>oneFocus.bulk(['A2','A4'],'done')],['duplicate',()=>oneFocus.bulk(['A5','B6'],'duplicate')],['delete',()=>oneFocus.bulk(['A5','B6'],'delete')]],
edit:[['rename',()=>oneFocus.task('rename','A1','uno')],['later',()=>oneFocus.task('unschedule','A3')],['today',()=>oneFocus.task('schedule','A5')],['order',()=>oneFocus.task('move','A4',null)]],
more:[['duplicate x2',()=>oneFocus.duplicate('A1',2)],['quick dup',()=>oneFocus.quickDuplicate&&oneFocus.quickDuplicate('A2')],['delete',()=>oneFocus.task('delete','A4')],['add + done at once',async()=>{await oneFocus.task('add','today','new');const s=await oneFocus.getState();const t=s.today.open.find(x=>x.title==='new');await oneFocus.task('complete',t.id)}]]};
let bad=0;
(async()=>{const app=await _electron.launch({executablePath:require(ROOT+'/node_modules/electron'),args:['--no-sandbox',__dirname],env:{...process.env,XDG_CONFIG_HOME:cfg,ROOT},timeout:25000});setTimeout(()=>{console.log(tag,set,'TIMEOUT');app.process().kill()},70000).unref();
const errs=[];const w=await app.firstWindow();w.on('pageerror',e=>errs.push(String(e)));await w.waitForTimeout(5000);
const sig=`(s=>JSON.stringify({now:s.current&&s.current.title,next:s.next&&s.next.title,open:s.today.open.map(t=>[t.title,t.due&&t.due.slice(0,10),t.list,(t.items||[]).map(i=>i.title+(i.done?'✓':'')).join(),(p=>p&&p.plan?new Date(p.plan.start).toTimeString().slice(0,5)+'+'+p.plan.mins:'')(s.plans['g:'+t.id])].join('/')),done:s.today.done.map(t=>t.title)}))`;
await w.evaluate(sig=>{const f=eval(sig);window.seen=[];window.day=n=>{const d=new Date();d.setDate(d.getDate()+n);return [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-')};window.mark=()=>oneFocus.getState().then(s=>{seen=[f(s)]});const iv=async()=>{const x=f(await oneFocus.getState());if(seen[seen.length-1]!==x)seen.push(x)};setInterval(iv,25)},sig);
console.log(tag,set,'first next:',await w.evaluate(async()=>{const s=await oneFocus.getState();return (s.next&&s.next.title)+' err='+s.today.error}));
for(const [name,fn] of S[set]){await w.evaluate(()=>mark());await w.evaluate(`(${fn})()`);await w.waitForTimeout(6500);
 const v=await w.evaluate(()=>seen);const back=v.filter((x,i)=>v.indexOf(x)<i).length;if(back||v.length>2)bad++;console.log(tag,set,back||v.length>2?'JUMPS':'clean',name,'states',v.length,back||v.length>2?'\n   '+v.map(x=>x.slice(0,420)).join('\n   '):'')}
console.log(tag,set,'end',await w.evaluate(()=>seen[seen.length-1]),'\n   google',await app.evaluate(()=>JSON.stringify(Object.values(G.T).flat().map(t=>t.title+(t.status==='completed'?'✓':'')+(t.due?'':'·')))),'errs',errs);await app.evaluate(({app})=>app.exit(0)).catch(()=>{});process.exit(bad||errs.length?1:0)})().catch(e=>{console.log(tag,set,'FAIL',String(e).slice(0,400));process.exit(1)});
