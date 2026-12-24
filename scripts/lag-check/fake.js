// Slow, stale Google: writes take 350ms; list reads take 900ms and show the lists as they were 1.2s before.
const R=process.env.ROOT,g=require(R+'/src/google.js');const w=ms=>new Promise(r=>setTimeout(r,ms));
const DD=()=>{const d=new Date();return [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-')+'T00:00:00.000Z'};
let L=['A','B'].map(id=>({id,title:'List '+id}));const T={A:[],B:[]};let n=0;const mk=(l,title,x={})=>T[l].push({id:l+(++n),title,status:'needsAction',...x});
['one','two','three','four'].forEach(x=>mk('A',x,{due:DD()}));mk('A','undated');mk('B','five',{due:DD()});['s1','s2','s3'].forEach(x=>mk('A',x,{parent:'A2'}));
const hist=[[0,JSON.stringify(T)]];const snap=()=>hist.push([Date.now(),JSON.stringify(T)]);
const stale=()=>{const t=Date.now()-1200;return JSON.parse(hist.filter(h=>h[0]<=t).pop()[1])};global.G={T,log:[]};
g.Client.prototype.api=async(m,p,b)=>{const u=new URL('http://x'+p),s=u.pathname.split('/'),l=s[2],id=s[4];
 if(s[1]==='users'){await w(80);return s[4]?L.find(x=>x.id===s[4]):{items:L}}
 if(m==='GET'&&!id){const r=stale();await w(900);return{items:r[l].map((t,i)=>({...t,position:String(i).padStart(5,'0')}))}}
 await w(350);if(G.refuse&&m!=='GET')throw new Error('Refused');if(m!=='GET')G.log.push(m+' '+p);
 if(!id){const t={id:l+(++n),title:b.title,status:'needsAction',due:b.due,parent:u.searchParams.get('parent')||undefined};const pr=u.searchParams.get('previous');T[l].splice(pr?T[l].findIndex(x=>x.id===pr)+1:0,0,t);snap();return t}
 const i=T[l].findIndex(x=>x.id===id);if(i<0)throw new Error('Task not found '+p);if(m==='GET')return{...T[l][i]};
 if(m==='DELETE'){T[l].splice(i,1);snap();return null}
 if(s[5]==='move'){let[t]=T[l].splice(i,1);const d=u.searchParams.get('destinationTasklist');if(d){t={...t,id:d+'n'+(++n)};T[d].unshift(t);snap();return t}
  const pr=u.searchParams.get('previous');T[l].splice(pr?T[l].findIndex(x=>x.id===pr)+1:0,0,t);snap();return t}
 if(m==='PUT')T[l][i]={...b};else{Object.assign(T[l][i],b);if(b.status==='completed')T[l][i].completed=new Date().toISOString();if(b.status==='needsAction')delete T[l][i].completed}snap();return T[l][i]};
require(R+'/src/main.js');
