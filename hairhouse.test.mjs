import {test} from 'node:test';import assert from 'node:assert/strict';
import {deflateRawSync} from 'node:zlib';
import {readFileSync} from 'node:fs';
import {APP,users,session,verify,validate} from './netlify/functions/hairhouse.mjs';
const source=APP.slice(APP.indexOf('function match('),APP.indexOf('const $='));
const {forecast,match,extract,duplicates,receiptAlerts,outflowWindows}=await import('data:text/javascript;base64,'+Buffer.from(source+'\nexport {forecast,match,extract,duplicates,receiptAlerts,outflowWindows};').toString('base64'));
const data=(items=[])=>({version:1,balance:{cents:100000,date:'2026-10-07'},items});const item=(p={})=>({id:'1',kind:'invoice',supplier:'Example',reference:'I1',cents:10000,date:'2026-10-08',status:'confirmed',notes:'',...p});
const cases=[['invoice', [item()],90000],['review excluded',[item({status:'review'})],100000],['paid before balance excluded',[item({status:'paid',paidDate:'2026-10-06'})],100000],['paid after balance deducted',[item({status:'paid',paidDate:'2026-10-08'})],90000],['estimated order',[item({kind:'order',status:'estimated'})],90000],['order matched once',[item({id:'po',kind:'order'}),item({id:'inv',orderId:'po'})],90000],['partial invoices',[item({id:'po',kind:'order'}),item({id:'inv',orderId:'po',cents:4000})],90000],['credit reduces payable',[item(),item({id:'c',kind:'credit',cents:2000})],92000],['credit does not restore order',[item({id:'po',kind:'order'}),item({orderId:'po'}),item({id:'c',kind:'credit',orderId:'po',cents:2000})],92000],['sales excluded from conservative',[item({kind:'inflow',cents:50000})],100000],['cancelled excluded',[item({status:'cancelled'})],100000],['overdue reserved',[item({date:'2026-10-01'})],90000]];
for(const [name,items,min] of cases)test(name,()=>assert.equal(forecast(data(items)).minimum,min));
test('12 weeks',()=>assert.equal(forecast(data()).weeks.length,12));test('negative cash visible',()=>assert.equal(forecast(data([item({cents:200000})])).minimum,-100000));test('duplicates case insensitive',()=>assert.equal(duplicates([item(),item({id:'2',reference:'i1'})]).length,1));test('duplicates ignores punctuation',()=>assert.equal(duplicates([item(),item({id:'2',reference:'I 1'})]).length,1));test('blank reference duplicate blocked',()=>assert.equal(duplicates([item({reference:''}),item({id:'2',reference:''})]).length,1));test('blank reference different date allowed',()=>assert.equal(duplicates([item({reference:''}),item({id:'2',reference:'',date:'2026-10-09'})]).length,0));test('blank reference different amount allowed',()=>assert.equal(duplicates([item({reference:''}),item({id:'2',reference:'',cents:5000})]).length,0));test('pack mismatch',()=>assert.ok(match({...item(),lines:[{sku:'a',qty:3,pack:6}]},{...item(),lines:[{sku:'a',qty:6,pack:1}]}).length));test('quantity matches',()=>assert.deepEqual(match({...item(),lines:[{sku:'a',qty:3,pack:6}]},{...item(),lines:[{sku:'a',qty:18,pack:1}]}),[]));test('late receipts',()=>assert.deepEqual(receiptAlerts([item({receiptExpected:'2026-09-20',lines:[{sku:'a',qty:3,pack:6,received:6}]})],'2026-10-07'),['1']));test('received not late',()=>assert.deepEqual(receiptAlerts([item({receiptExpected:'2026-09-20',lines:[{sku:'a',qty:3,pack:6,received:18}]})],'2026-10-07'),[]));test('valid data',()=>assert.equal(validate(data([item()])).version,1));test('invalid dates',()=>assert.throws(()=>validate(data([item({date:'2026-02-30'})]))));test('invalid negative',()=>assert.throws(()=>validate(data([item({cents:-1})]))));test('wrong supplier match',()=>assert.throws(()=>validate(data([item({id:'po',kind:'order'}),item({orderId:'po',supplier:'other'})]))));test('missing configuration fails closed',()=>assert.deepEqual(users({}),[]));test('third user rejected',()=>assert.deepEqual(users({HAIRHOUSE_USERS:'[{},{},{}]'}),[]));test('session integrity and expiry',()=>{const s='x'.repeat(48),u=[{email:'a@example.com'}],token=session('a@example.com',s,0);assert.equal(verify(token,s,u,100),'a@example.com');assert.equal(verify(token+'x',s,u,100),null);assert.equal(verify(token,s,u,9*3600e3),null);assert.equal(verify(token,s,[],100),null);});test('generic extraction is review candidate',()=>{const r=extract('Invoice Number INV-12 Due Date 05/11/2026 Total Due $1,200.00');assert.equal(r.reference,'INV-12');assert.equal(r.cents,120000);assert.equal(r.date,'2026-11-05');});
test('extraction keeps invoice date separate; actual due date takes priority',()=>{const r=extract('Invoice Number INV-9 Invoice Date 15/10/2026 Total Due $100.00');assert.equal(r.invoiceDate,'2026-10-15');assert.equal(r.date,'','no due date: left empty for the terms estimate');const both=extract('Invoice Number INV-12 Invoice Date 01/10/2026 Due Date 05/11/2026 Total Due $1,200.00');assert.equal(both.date,'2026-11-05','actual due date takes priority');assert.equal(both.invoiceDate,'2026-10-01');});
test('L\'Oreal tax invoice format populates all fields',()=>{const t=[`Page 1 of 2`,` COMPANY ADDRESS    L'OREAL AUSTRALIA PTY LTD`,`TAX INVOICE : 6100000001`,`TAX INVOICE DATE : 19.10.2026`,`CONDITIONS   45 Days Payment Term`,` L'OREAL ORDER   230000001`,` TOTAL TO BE PAID (INCLUDING GST)   AUD   1,234.56`,` DUE DATE   BY 04.12.2026   1,234.56`].join('\n');const r=extract(t);assert.equal(r.supplier,"L'Oreal Australia");assert.equal(r.reference,'6100000001');assert.equal(r.cents,123456);assert.equal(r.invoiceDate,'2026-10-19');assert.equal(r.date,'2026-12-04','printed due date takes priority over terms');assert.ok(r.notes.includes('230000001'));});

test('paid linked invoice does not reopen order reserve',()=>assert.equal(forecast(data([item({id:'po',kind:'order'}),item({id:'paid',orderId:'po',status:'paid',paidDate:'2026-10-06'})])).minimum,100000));
test('credit owed not spendable',()=>assert.equal(forecast(data([item({kind:'creditOwed',cents:50000})])).minimum,100000));
const predictionSource=APP.slice(APP.indexOf('function match('),APP.indexOf('const $='));const {bankHistory,historyPrediction,storedBankRows}=await import('data:text/javascript;base64,'+Buffer.from(predictionSource+'\nexport {bankHistory,historyPrediction,storedBankRows};').toString('base64'));
const rows=[];let balance=100000;for(let n=0;n<35;n++){const date=new Date(Date.UTC(2026,7,3+n)).toISOString().slice(0,10);const d=date.split('-').reverse().join('/');balance+=1000;rows.unshift(`${d},10.00,Direct Credit ANZ Worldline,${balance/100}`);}
const model=bankHistory(rows.join('\n')),predictionData={version:1,balance:{cents:100000,date:'2026-09-06'},items:[],historyModel:model};
test('complete weeks only',()=>{assert.equal(model.weeks,4);assert.equal(model.start,'2026-08-03');assert.equal(model.end,'2026-08-30');});
test('sales prediction deterministic',()=>{assert.equal(historyPrediction(predictionData).next7,107000);assert.equal(historyPrediction(predictionData).next30,130000);});
test('bad balance chain rejected',()=>assert.throws(()=>bankHistory(rows.join('\n').replace('1350','9999'))));
test('committed floor not added twice',()=>{const m={...model,daily:model.daily.map(d=>({...d,'other debits':1000}))};const items=[{id:'i',kind:'expense',status:'confirmed',date:'2026-09-07',cents:10000,supplier:'Example',reference:'',notes:''}];assert.equal(historyPrediction({...predictionData,historyModel:m,items}).next7,97000);});
test('history is optional',()=>assert.equal(historyPrediction({...predictionData,historyModel:null}),null));
test('invalid history blocked server side',()=>assert.throws(()=>validate({...predictionData,historyModel:{...model,daily:[]}})));
test('import record validated server side',()=>{assert.throws(()=>validate({...predictionData,lastImport:{date:'12 Oct',added:1,skipped:0}}));assert.throws(()=>validate({...predictionData,lastImport:{date:'2026-10-12',added:-1,skipped:0}}));validate({...predictionData,lastImport:{date:'2026-10-12',added:3,skipped:5}});validate(predictionData);});
test('margin windows use trailing days of actual settlements',()=>{const w=model.margin.windows;assert.deepEqual(w.map(x=>x.days),[7,14,30]);assert.equal(w[0].sales,7*1000);assert.equal(w[2].sales,30*1000);assert.equal(w[0].rent,0);});
test('margin windows validated server side',()=>{assert.throws(()=>validate({...predictionData,historyModel:{...model,margin:{windows:[{days:9}]}}}));validate(predictionData);});
test('margin months cover calendar months with partial flags',()=>{const mo=model.margin.months;assert.deepEqual(mo.map(x=>x.key),['2026-08','2026-09']);assert.equal(mo[0].partial,true);assert.equal(mo[0].start,'2026-08-03');assert.equal(mo[0].sales,29*1000);assert.equal(mo[1].partial,true);assert.equal(mo[1].sales,6*1000);});
test('margin months validated server side',()=>assert.throws(()=>validate({...predictionData,historyModel:{...model,margin:{...model.margin,months:[{key:'bad'}]}}})));
test('margin windows reconcile to bank balance change',()=>{for(const w of [...model.margin.windows,...model.margin.months])assert.equal(w.sales+w.credits-w.staff-w.insurance-w.suppliers-w.royalty-w.rent-w.other-(w.marketing||0)-(w.loans||0)-(w.tax||0)-(w.utilities||0)-(w.fees||0)-(w.coffee||0)-(w.personal||0),w.change);assert.equal(model.margin.windows[0].change,7*1000);});
const mkRows=(from,to,fn)=>{const out=[];for(let n=from;n<=to;n++)out.unshift(fn(n));return out;};
{const all=rows.slice();// newest first, 35 rows
 const A=all.slice(0,20).join('\n'),B=all.slice(15).join('\n');
 test('two overlapping CSVs merge to the single-file model',()=>{const m=bankHistory([B,A]);assert.equal(m.rows,35);assert.equal(m.merge.duplicates,5);assert.deepEqual({...m,merge:undefined},{...model,merge:undefined});});
 test('adjacent CSVs with no overlap still join by balance chain',()=>{const m=bankHistory([all.slice(0,20).join('\n'),all.slice(20).join('\n')]);assert.equal(m.rows,35);assert.equal(m.merge.duplicates,0);});
 test('CSVs with a gap are rejected',()=>assert.throws(()=>bankHistory([all.slice(0,15).join('\n'),all.slice(20).join('\n')]),/do not join/));
 test('contained duplicate file adds nothing',()=>assert.equal(bankHistory([all.join('\n'),all.slice(5,25).join('\n')]).rows,35));
 {const full=[];let bal=100000;const oldestFirst=[];for(let n=0;n<30;n++){const d=new Date(Date.UTC(2026,7,3+Math.floor(n/2))).toISOString().slice(0,10).split('-').reverse().join('/');const amt=n===10||n===11?-4:10;bal+=amt*100;oldestFirst.push(`${d},${amt.toFixed(2)},${amt<0?'Card fee':'ANZ Worldline'},${bal/100}`);}
 const nf=oldestFirst.reverse();// newest first, rows 19 and 18 are the two identical fees
 test('identical same-day fees both survive an overlapping merge',()=>{const m=bankHistory([nf.slice(0,20).join('\n'),nf.slice(8).join('\n')]);assert.equal(m.rows,30);assert.equal(m.merge.duplicates,12);});
 test('same fee on same day in both files is not double counted or dropped',()=>{const m=bankHistory([nf.slice(0,22).join('\n'),nf.slice(8).join('\n')]);assert.equal(m.rows,30);});
}
}

{const all=rows.slice(),base=bankHistory(all.join('\n')),stored=storedBankRows(base);
 test('saved history rebuilds bank rows with balances',()=>{assert.equal(stored.length,35);assert.equal(stored[0].balance,base.latestCents);for(let n=0;n<stored.length-1;n++)assert.equal(stored[n].balance,stored[n+1].balance+stored[n].cents);});
 const feed=[];let bal=base.latestCents;for(let n=0;n<10;n++){const ds=new Date(Date.UTC(2026,8,7+n)).toISOString().slice(0,10).split('-').reverse().join('/');bal+=1000;feed.unshift(`${ds},10.00,Direct Credit ANZ Worldline,${bal/100}`);}
 test('a new feed extends saved history without re-selecting old files',()=>{const m=bankHistory([feed.join('\n'),stored]);assert.equal(m.rows,45);assert.equal(m.latestCents,bal);});
 test('re-importing the same export adds nothing',()=>assert.equal(bankHistory([all.join('\n'),stored]).rows,35));
 test('an overlapping new feed skips the overlap silently',()=>{const m=bankHistory([feed.concat(all.slice(0,30)).join('\n'),stored]);assert.equal(m.rows,45);assert.equal(m.merge.duplicates,30);});
 test('a feed with a gap to saved history is rejected with the missing dates',()=>assert.throws(()=>bankHistory([feed.slice(0,7).join('\n'),stored]),/do not join/));
}
{const long=[];let lb=500000;for(let n=0;n<28;n++){const ds=new Date(Date.UTC(2026,8,1+n)).toISOString().slice(0,10).split('-').reverse().join('/');lb+=1000;long.unshift(`${ds},10.00,${'Direct Credit ANZ Worldline settlement reference '+'x'.repeat(140)},${lb/100}`);}
 test('references trimmed in saved history still dedupe against the raw export',()=>{const st=storedBankRows(bankHistory(long.join('\n')));assert.equal(bankHistory([long.join('\n'),st]).rows,28);});
}
{const {parseCashTenders,mergeCash,cashIn}=await import('data:text/javascript;base64,'+Buffer.from(predictionSource+'\nexport {parseCashTenders,mergeCash,cashIn};').toString('base64'));
const cell=(t,v)=>`<Cell><Data ss:Type="${t}">${v}</Data></Cell>`,hdr=['Date','Location','Visa','Cash','Total Cash &amp; Cards'].map(x=>cell('String',x)).join('');
const xml=(rows,loc='Store A')=>`<Workbook><Worksheet><Table><Row>${hdr}</Row>${rows.map(([d,c])=>`<Row>${cell('DateTime',d+'T00:00:00')}${cell('String',loc)}${cell('Number','.00')}${cell('Number',c)}${cell('Number',c)}</Row>`).join('')}<Row>${cell('String','Overall Total')}${cell('String','')}${cell('Number','0')}${cell('Number','999')}</Row></Table></Worksheet></Workbook>`;
test('cash tenders parsed from NetSuite xml, total row ignored',()=>{const c=parseCashTenders(xml([['2026-09-01','100.50'],['2026-09-03','.00'],['2026-09-04','20']]));assert.equal(c.start,'2026-09-01');assert.equal(c.end,'2026-09-04');assert.deepEqual(c.days,[['2026-09-01',10050],['2026-09-03',0],['2026-09-04',2000]]);});
test('cash tenders rejects wrong file and several stores',()=>{assert.throws(()=>parseCashTenders('hello'));assert.throws(()=>parseCashTenders('<Workbook><Row><Cell><Data ss:Type="String">Date</Data></Cell></Row></Workbook>'),/No Date and Cash/);const two=xml([['2026-09-01','1']],'A').replace('</Table>','')+'';assert.throws(()=>parseCashTenders(xml([['2026-09-01','1']]).replace('</Row></Table>',`</Row><Row>${cell('DateTime','2026-09-02T00:00:00')}${cell('String','Store B')}${cell('Number','0')}${cell('Number','5')}</Row></Table>`)),/several locations/);});
test('cash merge overrides overlap, replaces on gap, window sums',()=>{const a=parseCashTenders(xml([['2026-09-01','10'],['2026-09-02','20']])),b=parseCashTenders(xml([['2026-09-02','25'],['2026-09-03','30']]));const r=mergeCash(a,b);assert.equal(r.replaced,false);assert.deepEqual(r.merged.days,[['2026-09-01',1000],['2026-09-02',2500],['2026-09-03',3000]]);assert.equal(cashIn(r.merged,'2026-09-02','2026-09-03').cents,5500);assert.equal(cashIn(r.merged,'2026-08-30','2026-09-03').covered,false);assert.equal(mergeCash(a,parseCashTenders(xml([['2026-10-09','1']]))).replaced,true);});
test('cash sales validated server side',()=>{assert.throws(()=>validate({...predictionData,cashSales:{version:1,start:'2026-09-01',end:'2026-09-02',days:[['bad',1]]}}));validate({...predictionData,cashSales:{version:1,start:'2026-09-01',end:'2026-09-02',days:[['2026-09-01',1]]}});});
}
{const descs=[['-100.00','Direct Debit 403450 Commonwealth Bank Loan Rypmt to 062703'],['-50.00','Direct Debit 313094 HAIRHOUSE WAREHO MARK3026853'],['-4.00','HUANG INVENTIONS P/L WETHERILL PAR AU Card xx1366'],['-30.00','TAX OFFICE PAYMENTS NetBank BPAY'],['-20.00','Direct Debit 523295 AFTERPAY AUSTRAL'],['-10.00','Transfer To Unknown Vendor Pty'],['-500.00','THE HILLS GRAMMA 27845']];
 const lines=[];let bal=1000000;const oldest=[];for(let n=0;n<28;n++){const d=new Date(Date.UTC(2026,8,1+n)).toISOString().slice(0,10).split('-').reverse().join('/');const x=n<7?descs[n]:['10.00','Direct Credit ANZ Worldline'];bal=Math.round(bal+Number(x[0])*100);oldest.push(`${d},${x[0]},${x[1]},${bal/100}`);}
 const m=bankHistory(oldest.reverse().join('\n')),w=m.margin.months[0];
 test('new cost categories classify recurring payees',()=>{assert.equal(w.loans,10000);assert.equal(w.marketing,5000);assert.equal(w.coffee,400);assert.equal(w.tax,3000);assert.equal(w.fees,2000);assert.equal(w.other,1000);assert.equal(w.personal,50000);assert.equal(w.sales+w.credits-w.personal-w.loans-w.marketing-w.coffee-w.tax-w.fees-w.other-w.staff-w.insurance-w.suppliers-w.royalty-w.rent,w.change);});
}
import {splitTx} from './netlify/functions/hairhouse.mjs';
test('splitTx removes transactions from the stored workspace copy only',()=>{const d={version:1,historyModel:{margin:{windows:[],tx:[['2026-10-01',-5,'','A']]}}};const s=splitTx(d);assert.equal(s.tx.length,1);assert.equal('tx' in s.data.historyModel.margin,false);assert.equal('tx' in d.historyModel.margin,true);assert.equal(splitTx({version:1}).tx,null);});
import {gmailSync} from './netlify/functions/hairhouse.mjs';
test('gmailSync adds new invoice emails once and keeps resume state',async()=>{
 const blobs=new Map();const store={get:async(k,o)=>{const v=blobs.get(k);if(v===undefined)return null;return v;},setJSON:async(k,v)=>{blobs.set(k,JSON.parse(JSON.stringify(v)));},set:async(k,v)=>{blobs.set(k,v);},delete:async k=>{blobs.delete(k);}};
 const env={GMAIL_CLIENT_ID:'c',GMAIL_CLIENT_SECRET:'s',GMAIL_REFRESH_TOKEN:'r'};
 const pdf=Buffer.from('%PDF-1.4 fake').toString('base64url');
 const msgs={m1:{id:'m1',internalDate:String(Date.parse('2026-10-08T01:00:00Z')),payload:{headers:[{name:'From',value:'Supplier <a@b.c>'},{name:'Subject',value:'Invoice 123'}],parts:[{filename:'inv.pdf',mimeType:'application/pdf',body:{attachmentId:'a1',size:12}}]}},m2:{id:'m2',internalDate:String(Date.parse('2026-10-08T02:00:00Z')),payload:{headers:[{name:'From',value:'x@y.z'},{name:'Subject',value:'Hello'}],body:{}}}};
 const calls=[];const f=async(u,o)=>{u=String(u);calls.push(u);const J=x=>({ok:true,status:200,json:async()=>x});if(u.includes('oauth2'))return J({access_token:'t'});if(u.includes('/attachments/'))return J({data:pdf});if(/messages\?/.test(u))return J({messages:[{id:'m1'},{id:'m2'}]});const id=u.match(/messages\/(\w+)\?format/)[1];return J(msgs[id]);};
 const now=Date.parse('2026-10-09T00:00:00Z');
 assert.equal((await gmailSync({env:{},store,fetchFn:f,now})).configured,false);
 const r=await gmailSync({env,store,fetchFn:f,now});assert.equal(r.added,2);
 const idx=blobs.get('inbox/index');assert.equal(idx.items.length,2);assert.equal(idx.items[0].hasFile,true);assert.equal(idx.items[1].hasFile,false);assert.ok(blobs.get('inbox/file/m1-1').length>0);assert.ok(idx.lastSync);
 const r2=await gmailSync({env,store,fetchFn:f,now:now+864e5});assert.equal(r2.added,0);assert.equal(blobs.get('inbox/index').items.length,2);
});
test('custom date range sums only that window',async()=>{
 const src=APP.slice(APP.indexOf('function mkCat('),APP.indexOf('function mkCat(')+APP.slice(APP.indexOf('function mkCat(')).indexOf('\nfunction ')),cw=APP.slice(APP.indexOf('function customWin('),APP.indexOf('function customTile('));
 const {customWin}=await import('data:text/javascript;base64,'+Buffer.from(src+'\n'+APP.slice(APP.indexOf('function franchisorSplit'),APP.indexOf('function buildMargin')).replace(/\\n$/,'')+'\n'+cw+'\nexport {customWin};').toString('base64'));
 const tx=[['2026-10-11',50000,0,'ANZ WORLDLINE'],['2026-10-08',-10000,0,'WAGES'],['2026-10-06',20000,0,'ANZ WORLDLINE'],['2026-10-05',99900,0,'ANZ WORLDLINE']];
 const w=customWin(tx,'2026-10-06','2026-10-11');assert.equal(w.sales,70000);assert.equal(w.staff,10000);assert.equal(w.change,60000);
});
test('avg per week only for long periods',async()=>{
 const i=APP.indexOf('function avgWeek(');const src=APP.slice(i,APP.indexOf('\nfunction marginTile(',i));
 const {avgWeek}=await import('data:text/javascript;base64,'+Buffer.from('const money=c=>"$"+(c/100).toFixed(2);\n'+src+'\nexport {avgWeek};').toString('base64'));
 assert.equal(avgWeek({start:'2026-10-06',end:'2026-10-12',sales:100},null),'');
 const h=avgWeek({start:'2026-04-01',end:'2026-09-29',sales:2600000},{cents:260000});assert.match(h,/\$1000\.00/);assert.match(h,/\$1100\.00/);
});
test('statement lines missing from planner are offered once, by invoice number',async()=>{
 const i=APP.indexOf('function missingFromStatement(');const src=APP.slice(i,APP.indexOf('\nfunction parseBankCSV(',i));
 const ps=APP.slice(APP.indexOf('function parseStatement('),APP.indexOf('\nfunction missingFromStatement('));
 const tf=APP.slice(APP.indexOf('function lorealName('),APP.indexOf('\nfunction allocations('));
 const pre='const day=x=>Date.parse(x+"T00:00:00Z"),plus=(x,n)=>new Date(day(x)+n*864e5).toISOString().slice(0,10),money=c=>"$"+(c/100).toFixed(2);\n';
 const nr=APP.slice(APP.indexOf('function normRef('),APP.indexOf('\nfunction duplicates('));const {missingFromStatement,parseStatement}=await import('data:text/javascript;base64,'+Buffer.from(pre+tf+'\n'+ps+'\n'+src+'\n'+nr+'\nexport {missingFromStatement,parseStatement};').toString('base64'));
 const st=parseStatement('Collective Brands Statement Date 13/10/2026 Amount Due $300.00 1/7/2025 Balance Forward 0.00 8/9/2026 Invoice #111 400.00 100.00 21/9/2026 Invoice #222 120.00 220.00 6/10/2026 Invoice #333 80.00 300.00');
 assert.equal(st.lines.length,3);assert.equal(st.lines[0].remainingCents,10000);
 const d={items:[{kind:'invoice',supplier:'Collective Brands',reference:'333'}],suppliers:[{name:'Collective Brands',days:30}]};
 const m=missingFromStatement(d,st);assert.deepEqual(m.map(x=>x.reference),['111','222']);assert.equal(m[0].cents,10000);assert.equal(m[0].date,'2026-10-08');assert.equal(m[1].date,'2026-10-21');assert.equal(m[0].status,'confirmed');assert.match(m[0].notes,/terms saved for Collective Brands/);
 d.items.push(...m);assert.equal(missingFromStatement(d,st).length,0);
});
test('statement adds apply owner credit terms: 30-day default, 45-day L\u2019Oreal, review only when no invoice date',async()=>{
 const tf=APP.slice(APP.indexOf('function lorealName('),APP.indexOf('\nfunction allocations('));
 const pre='const day=x=>Date.parse(x+"T00:00:00Z"),plus=(x,n)=>new Date(day(x)+n*864e5).toISOString().slice(0,10),money=c=>"$"+(c/100).toFixed(2);\n';
 const ps=APP.slice(APP.indexOf('function parseStatement('),APP.indexOf('\nfunction missingFromStatement('));
 const i=APP.indexOf('function missingFromStatement(');const src=APP.slice(i,APP.indexOf('\nfunction parseBankCSV(',i));
 const nr=APP.slice(APP.indexOf('function normRef('),APP.indexOf('\nfunction duplicates('));
 const {missingFromStatement,parseStatement}=await import('data:text/javascript;base64,'+Buffer.from(pre+tf+'\n'+ps+'\n'+src+'\n'+nr+'\nexport {missingFromStatement,parseStatement};').toString('base64'));
 const st=parseStatement('Collective Brands Statement Date 13/10/2026 Amount Due $300.00 1/7/2025 Balance Forward 0.00 8/9/2026 Invoice #111 400.00 100.00 21/9/2026 Invoice #222 120.00 220.00 6/10/2026 Invoice #333 80.00 300.00');
 const noTerms=missingFromStatement({items:[],suppliers:[]},st);
 assert.equal(noTerms.length,3);assert.equal(noTerms[0].status,'confirmed','owner 30-day rule grounds the estimate');assert.equal(noTerms[0].date,'2026-10-08');assert.match(noTerms[0].notes,/standard 30-day credit rule/);
 const loreal=missingFromStatement({items:[],suppliers:[]},{...st,supplier:"L'Oreal"});
 assert.equal(loreal[0].date,'2026-10-23','45-day L\u2019Oreal terms from invoice date');assert.match(loreal[0].notes,/45-day L'Or\u00e9al terms/);
 const saved=missingFromStatement({items:[],suppliers:[{name:"L'Oreal",days:60}]},{...st,supplier:"L'Oreal"});
 assert.equal(saved[0].date,'2026-11-07','saved terms win over the 45-day rule');
 const noDate=missingFromStatement({items:[],suppliers:[]},{supplier:'Demo',date:'2026-10-28',lines:[{reference:'X1',date:'',chargeCents:500,remainingCents:500}]});
 assert.equal(noDate[0].status,'review','no invoice date on the line: stays pending review');assert.equal(noDate[0].date,'','no invented due date');assert.equal(noDate[0].invoiceDate,'');assert.match(noDate[0].notes,/no invoice or due date/);
});

{const {xlsxTable,parseCashTable}=await import('data:text/javascript;base64,'+Buffer.from(predictionSource+'\nexport {xlsxTable,parseCashTable};').toString('base64'));
const crc32=buf=>{const t=[];for(let n=0;n<256;n++){let c=n;for(let k=0;k<8;k++)c=c&1?0xedb88320^(c>>>1):c>>>1;t[n]=c>>>0;}let crc=0xffffffff;for(const b of buf)crc=t[(crc^b)&255]^(crc>>>8);return (crc^0xffffffff)>>>0;};
const zip=files=>{const enc=s=>Buffer.from(s,'utf8'),chunks=[],central=[];let off=0;for(const [name,content] of files){const nb=enc(name),raw=enc(content),data=deflateRawSync(raw),crc=crc32(raw),lh=Buffer.alloc(30),ch=Buffer.alloc(46);lh.writeUInt32LE(0x04034b50,0);lh.writeUInt16LE(20,4);lh.writeUInt16LE(8,8);lh.writeUInt32LE(crc,14);lh.writeUInt32LE(data.length,18);lh.writeUInt32LE(raw.length,22);lh.writeUInt16LE(nb.length,26);ch.writeUInt32LE(0x02014b50,0);ch.writeUInt16LE(20,4);ch.writeUInt16LE(20,6);ch.writeUInt16LE(8,10);ch.writeUInt32LE(crc,16);ch.writeUInt32LE(data.length,20);ch.writeUInt32LE(raw.length,24);ch.writeUInt16LE(nb.length,28);ch.writeUInt32LE(off,42);chunks.push(lh,nb,data);central.push(ch,nb);off+=30+nb.length+data.length;}const cd=Buffer.concat(central),eo=Buffer.alloc(22);eo.writeUInt32LE(0x06054b50,0);eo.writeUInt16LE(files.length,8);eo.writeUInt16LE(files.length,10);eo.writeUInt32LE(cd.length,12);eo.writeUInt32LE(off,16);return Buffer.concat([...chunks,cd,eo]);};
const serial=(...d)=>(Date.UTC(...d)-Date.UTC(1899,11,30))/86400000;
const xlsx=rows=>zip([['xl/workbook.xml','<?xml version="1.0"?><workbook xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Sheet1" sheetId="1" r:id="rId1"/></sheets></workbook>'],['xl/_rels/workbook.xml.rels','<?xml version="1.0"?><Relationships><Relationship Id="rId1" Type="t" Target="worksheets/sheet1.xml"/></Relationships>'],['xl/styles.xml','<?xml version="1.0"?><styleSheet><numFmts count="1"><numFmt numFmtId="164" formatCode="dd/mm/yyyy"/></numFmts><cellXfs count="2"><xf numFmtId="0"/><xf numFmtId="164"/></cellXfs></styleSheet>'],['xl/sharedStrings.xml','<?xml version="1.0"?><sst><si><t>Date</t></si><si><t>Location</t></si><si><t>Visa</t></si><si><t>Cash</t></si><si><t>Total Cash &amp; Cards</t></si><si><t>Store A</t></si><si><t>Overall Total</t></si></sst>'],['xl/worksheets/sheet1.xml','<?xml version="1.0"?><worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>2</v></c><c r="D1" t="s"><v>3</v></c><c r="E1" t="s"><v>4</v></c></row>'+rows+'</sheetData></worksheet>']]);
const dataRow=(r,dateCell,cash)=>`<row r="${r}">${dateCell}<c r="B${r}" t="s"><v>5</v></c><c r="C${r}"><v>0</v></c><c r="D${r}"><v>${cash}</v></c><c r="E${r}"><v>${cash}</v></c></row>`;
test('cash tenders parsed from a real-structured xlsx (zip, shared strings, styled date serials)',async()=>{const f=xlsx(dataRow(2,`<c r="A2" s="1"><v>${serial(2026,8,1)}</v></c>`,'100.5')+dataRow(3,`<c r="A3" s="1"><v>${serial(2026,8,3)}</v></c>`,'0')+dataRow(4,`<c r="A4" s="1"><v>${serial(2026,8,4)}</v></c>`,'20')+'<row r="5"><c r="A5" t="s"><v>6</v></c><c r="D5"><v>999</v></c></row>');const c=parseCashTable(await xlsxTable(f));assert.equal(c.start,'2026-09-01');assert.equal(c.end,'2026-09-04');assert.deepEqual(c.days,[['2026-09-01',10050],['2026-09-03',0],['2026-09-04',2000]]);});
test('xlsx string dates in day/month/year form are accepted',async()=>{const f=xlsx(dataRow(2,'<c r="A2" t="inlineStr"><is><t>17/10/2026</t></is></c>','15'));const c=parseCashTable(await xlsxTable(f));assert.deepEqual(c.days,[['2026-10-17',1500]]);});
test('xlsx parser rejects files that are not spreadsheets',async()=>{await assert.rejects(()=>xlsxTable(Buffer.from('not a zip')),/Could not read this file/);await assert.rejects(()=>xlsxTable(zip([['readme.txt','hello']])),/Could not read this file/);});
}

const wdata=(items)=>({version:1,balance:{cents:100000,date:'2026-10-29'},items,suppliers:[]});
const witem=(p={})=>({id:Math.random().toString(36).slice(2),kind:'invoice',supplier:'Example',reference:'I1',cents:5000,date:'2026-10-30',status:'confirmed',notes:'',...p});
test('outflowWindows: overdue-only counts in every window, flagged',()=>{
  const r=outflowWindows(wdata([witem({date:'2026-10-01'})]),'2026-10-29');
  assert.equal(r.overdue,5000);
  assert.deepEqual(r.totals,[5000,5000,5000]);
  assert.equal(r.rows[0].length,1);
  assert.equal(r.rows[0][0].overdue,true);
});
test('outflowWindows: mixed overdue and future, cumulative, no double count',()=>{
  const r=outflowWindows(wdata([witem({date:'2026-10-01',cents:5000}),witem({date:'2026-11-02',cents:3000,reference:'I2'}),witem({date:'2026-11-20',cents:2000,reference:'I3'})]),'2026-10-29');
  assert.equal(r.overdue,5000);
  assert.deepEqual(r.totals,[8000,8000,10000]);
  assert.equal(r.rows[0].length,2);
  assert.equal(r.rows[2].length,3);
  assert.equal(r.rows[0].filter(x=>x.overdue).length,1);
});
test('outflowWindows: no overdue stays as before',()=>{
  const r=outflowWindows(wdata([witem({date:'2026-11-02'})]),'2026-10-29');
  assert.equal(r.overdue,0);
  assert.deepEqual(r.totals,[5000,5000,5000]);
  assert.equal(r.rows[0][0].overdue,false);
});

const statementFns=()=>{const ps=APP.slice(APP.indexOf('function parseStatement('),APP.indexOf('\nfunction missingFromStatement('));const pk=APP.slice(APP.indexOf('function pdfKind('),APP.indexOf('\nfunction statementCreated('));const sc=APP.slice(APP.indexOf('function statementCreated('),APP.indexOf('\nfunction statementMerge('));const sm=APP.slice(APP.indexOf('function statementMerge('),APP.indexOf('\nlet pdfQueue='));return import('data:text/javascript;base64,'+Buffer.from(ps+'\n'+pk+'\n'+sc+'\n'+sm+'\nexport {parseStatement,pdfKind,statementCreated,statementMerge};').toString('base64'));};
test("owner credit terms resolve: saved terms, then 45-day L'Oreal, then 30-day default",async()=>{
 const tf=APP.slice(APP.indexOf('function lorealName('),APP.indexOf('\nfunction allocations('));
 const {termsFor,lorealName}=await import('data:text/javascript;base64,'+Buffer.from(tf+'\nexport {termsFor,lorealName};').toString('base64'));
 assert.equal(termsFor({suppliers:[]},'Muk'),30);
 assert.equal(termsFor({suppliers:[]},'Collective Brands'),30,'no fuzzy cross-supplier merge');
 assert.equal(termsFor({suppliers:[]},"L'Oreal"),45);
 assert.equal(termsFor({suppliers:[]},"L'Or\u00e9al Australia Pty Ltd"),45);
 assert.equal(termsFor({suppliers:[]},'loreal'),45);
 assert.equal(termsFor({suppliers:[{name:"L'Oreal",days:60}]},"l'Oreal"),60,'saved terms win');
 assert.equal(termsFor({suppliers:[{name:'Muk',days:14}]},'Muk'),14);
 assert.ok(lorealName("L'Or\u00e9al")&&lorealName("L'Oreal")&&!lorealName('Collective Brands'));
});
test('shared pure functions stay identical between module and app bundle',()=>{
 const mod=readFileSync(new URL('./netlify/functions/hairhouse.mjs',import.meta.url),'utf8');
 const pick=(src,name)=>{const line=src.split('\n').find(l=>l.startsWith('function '+name+'('));assert.ok(line,name+' missing');return line;};
 for(const n of ['lorealName','termsInfo','termsFor','allocations','invoiceBalance','aging','parseStatement','parseBankCSV','aliasKey','bankAlias','bankSupplierGuess','matchBankPayments','validateLedger'])assert.equal(pick(APP,n),pick(mod,n),n+' differs between module and app');
});
test('statement parser carries payment rows and balance forward through running balances',async()=>{
 const {parseStatement}=await statementFns();
 const st=parseStatement('Demo Supplies Statement Date 28/10/2026 Amount Due $6,292.36 1/7/2025 Balance Forward 500.00 8/9/2026 Invoice #111 1,000.00 1,500.00 20/9/2026 Payment 208.00 1,292.00 6/10/2026 Invoice #222 5,000.36 6,292.36');
 assert.equal(st.lines.length,2);
 assert.equal(st.lines[0].remainingCents,100000);
 assert.equal(st.lines[1].remainingCents,500036);
 assert.equal(st.hasPayments,true);
 assert.equal(st.claimedCents,629236);
});
test('statement parser reads a full statement layout; remaining equals charge when unpaid',async()=>{
 const {parseStatement}=await statementFns();
 const st=parseStatement('Demo Supplies Pty Ltd\nStatement\nDate 28/10/2026\nAmount Due $1,000.00\nBill To DEMO STORE\nDate Description Charge Payment Balance\n1/7/2025 Balance Forward 0.00\n21/9/2026 Invoice #1001 400.00 400.00\n6/10/2026 Invoice #1002 600.00 1,000.00\nCurrent 1-30 Days 31-60 Days Amount Due\n0.00 1,000.00 0.00 $1,000.00\nRemittance Slip\nAmount Paid ______\n');
 assert.equal(st.supplier,'');
 assert.equal(st.date,'2026-10-28');
 assert.deepEqual(st.lines.map(l=>[l.reference,l.remainingCents]),[['1001',40000],['1002',60000]]);
 assert.equal(st.hasPayments,false);
});
test('pdfKind routes statements, unreadable statements and invoices',async()=>{
 const {pdfKind}=await statementFns();
 assert.equal(pdfKind('Supplier Statement Date 28/10/2026 Amount Due $400.00 21/9/2026 Invoice #1001 400.00 400.00'),'statement');
 assert.equal(pdfKind('ACME Statement Amount Due $10.00 nothing parseable here'),'statement-unread');
 assert.equal(pdfKind('TAX INVOICE HairCo Tracking Code 01 Oct 2026 INV-1 total due $50.00'),'invoice');
});
test('statement-created entries are detected and merged, keeping id and allocations target',async()=>{
 const {statementCreated,statementMerge}=await statementFns();
 const existing={id:'a',notes:'Added from supplier statement dated 2026-10-28. Amount is the remaining balance on the statement.',pdfHash:'h1',cents:100};
 const incoming={id:'b',notes:'PDF candidate.',pdfHash:'h2',cents:100};
 assert.equal(statementCreated(existing),true);
 assert.equal(statementCreated({notes:'manual entry'}),false);
 const m=statementMerge(existing,incoming);
 assert.equal(m.id,'a');
 assert.equal(m.pdfHash,'h2');
 assert.equal(m.cents,100);
 assert.match(m.notes,/Replaces the entry added from the supplier statement/);
 assert.equal(m.settledCents,undefined);
});
test('merge of a fuller original over a part-settled statement entry keeps the outstanding balance unchanged',async()=>{
 const {statementMerge}=await statementFns();
 const existing={id:'a',notes:'Added from supplier statement dated 2026-10-28. Amount is the remaining balance on the statement.',pdfHash:'',cents:10000,supplier:'Demo Supplies',reference:'555'};
 const incoming={id:'b',notes:'PDF candidate.',pdfHash:'h2',cents:40000,supplier:'Demo Supplies',reference:'555'};
 const m=statementMerge(existing,incoming);
 assert.equal(m.cents,40000);
 assert.equal(m.id,'a');
 assert.equal(m.settledCents,30000);
 assert.match(m.notes,/\$300\.00 of the original was already settled/);
});
test('settled-baseline merge: original 800 / statement remaining 500, then bank 300 leaves 200; over-allocation rejected',async()=>{
 const {statementMerge}=await statementFns();
 const {invoiceBalance}=await import('./netlify/functions/hairhouse.mjs');
 const vsrc=APP.slice(APP.indexOf('function validateLedger'),APP.indexOf('function paymentReadiness'));
 const {validateLedger}=await import('data:text/javascript;base64,'+Buffer.from('const day=x=>Date.parse(x+"T00:00:00Z");\n'+vsrc+'\nexport {validateLedger};').toString('base64'));
 const existing={id:'a',supplier:'Demo Supplies',reference:'555',kind:'invoice',status:'confirmed',cents:50000,notes:'Added from supplier statement dated 2026-10-28. Amount is the remaining balance on the statement.',pdfHash:''};
 const incoming={id:'b',supplier:'Demo Supplies',reference:'555',kind:'invoice',status:'confirmed',cents:80000,notes:'PDF candidate.',pdfHash:'h2'};
 const m=statementMerge(existing,incoming);
 assert.equal(m.cents,80000);assert.equal(m.settledCents,30000);
 const d={version:1,balance:{cents:0,date:'2026-10-29'},items:[m],payments:[]};
 assert.equal(invoiceBalance(d,m,'2026-10-29'),50000,'merge leaves outstanding unchanged');
 assert.equal(d.payments.length,0,'no cash payment fabricated');
 d.payments.push({id:'p1',supplier:'Demo Supplies',date:'2026-10-29',reference:'Supp Demo Supplies',cents:30000,source:'bank',allocations:[{invoiceId:'a',cents:30000}]});
 assert.equal(invoiceBalance(d,m,'2026-10-29'),20000,'a real 300 payment against 500 outstanding leaves 200, not 0');
 d.payments[0].allocations=[{invoiceId:'a',cents:60000}];
 assert.throws(()=>validateLedger(d),/Allocation exceeds outstanding/,'cannot allocate past the settled-adjusted outstanding');
 d.payments[0].cents=50000;d.payments[0].allocations=[{invoiceId:'a',cents:50000}];
 validateLedger(d);
 assert.equal(invoiceBalance(d,m,'2026-10-29'),0,'allocating the full outstanding settles the invoice');
});
test('cost percentages all use total sales (bank + till) when till sales are loaded',async()=>{
 const i=APP.indexOf('function marginTile(');const src=APP.slice(i,APP.indexOf('function spanTiles(',i));
 const pre='const money=c=>"$"+(c/100).toFixed(2),dm=x=>x,esc=x=>x,drillRows=[],data={cashSales:{start:"2026-01-01",end:"2026-12-31"}},cashIn=()=>({cents:200000,covered:true}),avgWeek=()=>"",sundryFor=()=>0,sundryWeekly=()=>100000;\n';
 const {marginTile}=await import('data:text/javascript;base64,'+Buffer.from(pre+src+'\nexport {marginTile};').toString('base64'));
 const h=marginTile({start:'2026-01-01',end:'2026-06-30',sales:800000,suppliers:300000,rent:100000,staff:100000,marketing:0},'t','s',true);
 assert.match(h,/Supplier payments<\/td><td class="money">\$3000\.00<\/td><td class="money muted">30\.0%/);
 assert.match(h,/Rent<\/td><td class="money">\$1000\.00<\/td><td class="money muted">10\.0%/);
 assert.match(h,/Staff[^<]*<\/td><td class="money">\$1000\.00<\/td><td class="money muted">10\.0%/);
});
test('since-store tile is wired in and starts 3 Feb 2026',()=>{assert.ok(APP.includes("STORE_START='2026-02-03'"));assert.ok(APP.includes('customTile()+sinceTile()+'));});
test('sundry cash expenses: default 1000/week, pro-rated, only off bank+till cash left',async()=>{const i=APP.indexOf('function sundryWeekly('),src=APP.slice(i,APP.indexOf('document.addEventListener(',i))+';export {sundryFor,sundryWeekly,setData};let data={};function setData(d){data=d;}';const m=await import('data:text/javascript;base64,'+Buffer.from(src).toString('base64'));assert.equal(m.sundryFor('2026-11-24','2026-11-30'),100000);assert.equal(m.sundryFor('2026-11-01','2026-11-30'),Math.round(100000*30/7));m.setData({sundryWeeklyCents:0});assert.equal(m.sundryFor('2026-11-24','2026-11-30'),0);m.setData({sundryWeeklyCents:-5});assert.equal(m.sundryWeekly(),100000);assert.ok(APP.includes('margin+cash.cents-sun'));assert.ok(APP.includes('mrow(\'Cash left after costs (bank)\',margin,'));});
test('shared data scope: only previews, read-only unless write enabled',async()=>{const src=(await import('node:fs')).readFileSync('./netlify/functions/hairhouse.mjs','utf8');assert.ok(src.includes("env.CONTEXT!=='production'&&/^preview-[0-9]{1,6}$/.test(String(env.HAIRHOUSE_DATA_SCOPE||''))"));assert.ok(src.includes("env.HAIRHOUSE_SHARED_WRITE!=='true'"));assert.ok(src.includes("if(readOnly&&req.method!=='GET'&&!['login','logout'].includes(action))return reply("));});
test('bank CSV accepts dates without leading zeros (Excel re-saved) and gives the same model',()=>{const unpadded=rows.map(l=>{const [d,...rest]=l.split(',');const [dd,mm,yy]=d.split('/');return [`${+dd}/${+mm}/${yy}`,...rest].join(',');});assert.deepEqual(bankHistory(unpadded.join('\n')),bankHistory(rows.join('\n')));});
{const src2=APP.slice(APP.indexOf('function mkCat'),APP.indexOf('function buildMargin'));const {mkCat:mk2}=await import('data:text/javascript;base64,'+Buffer.from(src2.replace(/\\n$/,'')+'\nexport {mkCat};').toString('base64'));
test('short NetBank-web descriptions sort like the long ones',()=>{assert.equal(mk2(-1000,'AMERICAN EXPRESS'),'fees');assert.equal(mk2(-500,'INTERNATIONAL TRANSACTION FEE'),'fees');assert.equal(mk2(-1000,'TRANSFER TO OTHER BANK NETBANK LOR INV 123'),'suppliers');assert.equal(mk2(-1000,'TRANSFER TO XX NETBANK HAIRHOUSE STOCK'),'store');assert.equal(mk2(-1000,'ESTABLISHMENT FEE'),'store');assert.equal(mk2(-1000,'TRANSFER TO NATIONWIDE ASSOCIATED STOCKT NETBANK'),'store');assert.equal(mk2(-1000,'TRANSFER TO OTHER BANK NETBANK ACCT RFR'),'other');assert.equal(mk2(500,'ESTABLISHMENT FEE REFUND'),'credits');assert.equal(mk2(-1000,'DIRECT DEBIT 636935 HAIRHOUSE WAREHO FRAN424463'),'royalty');assert.equal(mk2(-1000,'TRANSFER TO RM LEGAL'),'other');});}
{const src3=APP.slice(APP.indexOf('function franchisorSplit'),APP.indexOf('function buildMargin')).replace(/\\n$/,'');const {franchisorSplit}=await import('data:text/javascript;base64,'+Buffer.from(src3+'\nexport {franchisorSplit};').toString('base64'));
test('short franchisor debits split by day: largest is royalty, the rest marketing and online',()=>{const r=[{date:'2026-03-13',cents:-185605,reference:'Hairhouse (Westfield Doncaster) x'},{date:'2026-03-13',cents:-92803,reference:'Hairhouse (Westfield Doncaster) x'},{date:'2026-03-13',cents:-10508,reference:'Hairhouse (Westfield Doncaster) x'},{date:'2026-03-13',cents:5000,reference:'Hairhouse (Westfield Doncaster) credit'},{date:'2026-03-12',cents:-3000,reference:'Other shop'}];const o=franchisorSplit(r);assert.equal(o[0].reference,'HAIRHOUSE WAREHO FRAN');assert.equal(o[1].reference,'HAIRHOUSE WAREHO MARK');assert.equal(o[2].reference,'HAIRHOUSE WAREHO MARK');assert.equal(o[3].reference,r[3].reference);assert.equal(o[4].reference,'Other shop');assert.equal(r[0].reference,'Hairhouse (Westfield Doncaster) x');assert.equal(o.reduce((s,x)=>s+x.cents,0),r.reduce((s,x)=>s+x.cents,0));});}

{const src4=APP.slice(APP.indexOf('function franchisorSplit'),APP.indexOf('function buildMargin')).replace(/\\n$/,'');const {franTx}=await import('data:text/javascript;base64,'+Buffer.from(src4+'\nexport {franTx};').toString('base64'));
test('franTx keeps tx shape and only renames short franchisor rows',()=>{const tx=[['2026-03-13',-185605,'','Hairhouse (Westfield Doncaster) a'],['2026-03-13',-92803,'','Hairhouse (Westfield Doncaster) b'],['2026-03-13',-100,'','Cafe']];const o=franTx(tx);assert.equal(o.length,3);assert.deepEqual(o.map(r=>r[1]),[-185605,-92803,-100]);assert.equal(o[0][3],'HAIRHOUSE WAREHO FRAN');assert.equal(o[1][3],'HAIRHOUSE WAREHO MARK');assert.equal(o[2][3],'Cafe');assert.equal(tx[0][3],'Hairhouse (Westfield Doncaster) a');});}
{const A=APP,mc=A.slice(A.indexOf('function mkCat('),A.indexOf('function mkCat(')+A.slice(A.indexOf('function mkCat(')).indexOf('\nfunction ')),fr=A.slice(A.indexOf('function franchisorSplit'),A.indexOf('function buildMargin')).replace(/\\n$/,''),cw=A.slice(A.indexOf('function customWin('),A.indexOf('const STORE_START')),mt=A.slice(A.indexOf('function marginTile('),A.indexOf('function spanTiles'));
const stub="const drillRows=[];const data={};const money=c=>'$'+(c/100).toFixed(2);const dm=x=>x;const cashIn=()=>null;const avgWeek=()=>'';const sundryFor=()=>0;";
const {customWin,marginTile}=await import('data:text/javascript;base64,'+Buffer.from(stub+mc+'\n'+fr+'\n'+cw+'\n'+mt+'\nexport {customWin,marginTile};').toString('base64'));
test('store purchase is shown apart, not counted as a running cost, and the bank still ties',()=>{
 const tx=[['2026-02-10',100000,'','Anz Worldline'],['2026-02-09',-30000,'','Wages x'],['2026-02-05',-20000,'','Transfer to Rm Legal NetBank Ash Retail Hairhouse Stock Value'],['2026-02-04',-185000,'','Establishment Fee']];
 const w=customWin(tx,'2026-02-01','2026-02-28');assert.equal(w.store,205000);assert.equal(w.staff,30000);assert.equal(w.other||0,0);
 w.credits=0;w.change=100000-30000-205000;
 const h=marginTile(w,'T','S',true,'');
 assert.match(h,/Store purchase \(one-off, not in the costs above\)<\/td><td class="money">\$2050\.00/);
 assert.match(h,/Cash left after costs \(bank\)<\/th><th class="money good">\$700\.00/);
 assert.match(h,/Cash left after store purchase \(bank\)<\/th><th class="money bad">\$-1350\.00/);
 assert.match(h,/ties to statement/);
 const w2=customWin(tx.slice(0,2),'2026-02-01','2026-02-28');w2.credits=0;w2.change=70000;assert.doesNotMatch(marginTile(w2,'T','S',true,''),/Store purchase/);
});}

{const fs=await import('node:fs');
test('books host rules are host-specific and leave the public site rules alone',()=>{
 const t=fs.readFileSync(new URL('./netlify.toml',import.meta.url),'utf8'),blocks=t.split('[[redirects]]').slice(1).map(b=>b.trim());
 const from=b=>(b.match(/from = "([^"]*)"/)||[])[1];
 const bh=blocks.filter(b=>from(b).startsWith('https://books.jpfinder.com.au/'));
 assert.equal(bh.length,3);
 assert.deepEqual(bh.map(from),['https://books.jpfinder.com.au/hairhouse/*','https://books.jpfinder.com.au/robots.txt','https://books.jpfinder.com.au/*']);
 assert.ok(bh.every(b=>/force = true/.test(b)));
 assert.ok(!bh.some(b=>/\/\.netlify/.test(from(b))),'Netlify rejects redirect sources under /.netlify');
 const others=blocks.filter(b=>!from(b).startsWith('https://books.jpfinder.com.au/')).map(from);
 assert.deepEqual(others,['/hairhouse','/index.html','/*']);
 assert.ok(blocks.indexOf(blocks.find(b=>from(b)==='/hairhouse'))<blocks.indexOf(bh[0]));
 const c=fs.readFileSync(new URL('./hairhouse-build.cjs',import.meta.url),'utf8');
 assert.match(c,/Disallow: \//);assert.match(c,/HAIRHOUSE_PREVIEW_HOST_RULES/);
});}
{const src=APP.slice(APP.indexOf('function match('),APP.indexOf('const $='));
const {parseBankFile,parseBackup,bankHistory:bh,storedBankRows:sbr}=await import('data:text/javascript;base64,'+Buffer.from(src+'\nexport {parseBankFile,parseBackup,bankHistory,storedBankRows};').toString('base64'));
const bankLayout=[ '"06/12/2026","Cash Deposit Test ATM Sydney NSW 111111 Aus","2100","5568.74"','"06/12/2026","Cafe & Co (Test Centre)","-4","3468.74"','"04/12/2026","Test Supplier, Pty Ltd\'s Order","-7300.35","3472.74"','"04/12/2026","Pay Service","-6.49","10773.09"','"04/12/2026","Hairhouse (Test Store)","-1578.02","10779.58"'];
const header='"Date","Description","Amount","Balance"';
test('bank csv: description-before-amount layout parses with and without a header row',()=>{
 for(const text of [bankLayout.join('\n'),header+'\n'+bankLayout.join('\n'),'\uFEFF'+header+'\r\n'+bankLayout.join('\r\n')+'\r\n\r\n']){
  const r=parseBankFile(text);assert.equal(r.length,5);assert.deepEqual(r[0],{date:'2026-12-06',cents:210000,balance:556874,reference:'Cash Deposit Test ATM Sydney NSW 111111 Aus'});
  assert.equal(r[1].reference,'Cafe & Co (Test Centre)');assert.equal(r[1].cents,-400);assert.equal(r[2].reference,"Test Supplier, Pty Ltd's Order");assert.equal(r[2].cents,-730035);assert.equal(r[4].balance,1077958);}});
test('bank csv: the older amount-before-description layout still parses, with or without a header',()=>{
 const old=['06/12/2026,21.00,Credit A,100.00','05/12/2026,-4.00,Debit B,79.00'];
 assert.equal(parseBankFile(old.join('\n')).length,2);assert.equal(parseBankFile('Date,Amount,Description,Balance\n'+old.join('\n'))[1].reference,'Debit B');});
test('bank csv: a numeric description does not confuse the amount column',()=>{
 const r=parseBankFile(['06/12/2026,"12345","-4.00","100.00"','05/12/2026,"Fee",-4,104.00'].join('\n'));assert.equal(r[0].cents,-400);});
test('bank csv: bad files fail with a clear message',()=>{
 assert.throws(()=>parseBankFile(''),/No bank rows/);
 assert.throws(()=>parseBankFile('06/12/2026,"a",1'),/Expected 4 columns/);
 assert.throws(()=>parseBankFile('06/12/2026,"a","b","c"'),/Could not find the amount column/);
 assert.throws(()=>parseBankFile('31/13/2026,"a",1,5.00'),/Invalid bank row/);
 assert.throws(()=>parseBankFile('31/02/2026,"a",1,5.00'),/Invalid bank row/);
 assert.throws(()=>parseBankFile('06/12/2026,"a",1,5.00\n07/12/2026,"b",1,6.00'),/newest first/);});
test('bank csv: his layout joins saved history when the file overlaps a saved row, and not across a gap',()=>{
 const rowsOld=[];let b=2000000;for(let i=0;i<40;i++){const d=new Date(Date.UTC(2026,11,1)-i*864e5).toISOString().slice(0,10).split('-').reverse().join('/');rowsOld.push(`"${d}","Old row ${i}","-10.00","${(b/100).toFixed(2)}"`);b+=1000;}
 const saved=sbr(bh(rowsOld.join('\n')));
 const gap=['"06/12/2026","New A","-10.00","11000.00"','"05/12/2026","New B","5.00","11010.00"'];
 assert.throws(()=>bh([gap.join('\n'),saved]),/do not join/);
 const ok=['"03/12/2026","New A","-10.00","19990.00"','"01/12/2026","Old row 0","-10.00","20000.00"'];
 const m=bh([ok.join('\n'),saved]);assert.equal(m.rows,41);assert.equal(m.merge.duplicates,1);});
test('restore backup: accepts an export, drops server stamps, flags when it would replace data',()=>{
 const backup={version:1,balance:{cents:123400,date:'2026-12-01'},items:[],payments:[],suppliers:[],updatedAt:'2026-12-01T00:00:00Z',updatedBy:'a@example.test'};
 const r=parseBackup(JSON.stringify(backup),false);assert.equal(r.replaces,false);assert.equal(r.items,0);assert.equal(r.data.updatedAt,undefined);assert.equal(r.data.updatedBy,undefined);assert.equal(r.data.balance.cents,123400);
 assert.equal(parseBackup(JSON.stringify(backup),3).replaces,true);validate(r.data);});
test('restore backup: a backup that includes bank history round-trips through server validation',()=>{
 const rowsOld=[];let b=2000000;for(let i=0;i<40;i++){const d=new Date(Date.UTC(2026,10,29)-i*864e5).toISOString().slice(0,10).split('-').reverse().join('/');rowsOld.push(`${d},-10.00,Row ${i},${(b/100).toFixed(2)}`);b+=1000;}
 const hm=bh(rowsOld.join('\n')),data={version:1,balance:{cents:2000000,date:'2026-11-29'},items:[],historyModel:hm};
 const back=parseBackup(JSON.stringify(data,null,2),false).data;assert.deepEqual(validate(back).historyModel.latestCents,hm.latestCents);});
test('restore backup: anything that is not a backup is refused',()=>{
 for(const bad of ['','not json','[]','{}','{"version":2,"items":[],"balance":{"cents":1}}','{"version":1,"items":"x","balance":{"cents":1}}','{"version":1,"items":[]}','{"version":1,"items":[],"balance":{"cents":"1"}}'])assert.throws(()=>parseBackup(bad,false),/not a Hairhouse backup/);});
test('restore backup: the page has the restore control wired to the same save path',()=>{
 assert.match(APP,/id=\\?"restorefile\\?"/);assert.match(APP,/#restorefile'\)\.onchange/);assert.match(APP,/await persist\(r\.data\)/);assert.match(APP,/confirm\(/);});
}

{const src=APP.slice(APP.indexOf('function match('),APP.indexOf('const $='));
const {bankHistory:bh2,storedBankRows:sbr2}=await import('data:text/javascript;base64,'+Buffer.from(src+'\nexport {bankHistory,storedBankRows};').toString('base64'));
test('bank csv: a newer export that words the same transactions differently still joins saved history',()=>{
 const mk=(label,from,to)=>{const out=[];for(let i=from;i<to;i++){const d=new Date(Date.UTC(2026,11,6)-i*864e5).toISOString().slice(0,10).split('-').reverse().join('/');out.push(`"${d}","${label} ${i}","-10.00","${((3000000+i*1000)/100).toFixed(2)}"`);}return out;};
 const saved=sbr2(bh2(mk('Direct Debit 123456 LONG STYLE TEXT',5,50).join('\n')));
 const fresh=mk('Short text',0,9);
 const m=bh2([fresh.join('\n'),saved]);assert.equal(m.rows,50);assert.equal(m.merge.duplicates,4);assert.equal(m.latestCents,3000000);
 assert.throws(()=>bh2([mk('Short text',0,3).join('\n'),saved]),/do not join/);});
}

const spendSource=APP.slice(APP.indexOf('function match('),APP.indexOf('const $='));const {supplierSpend}=await import('data:text/javascript;base64,'+Buffer.from(spendSource+'\nexport {supplierSpend}').toString('base64'));
const aabRx=/(^|[^a-z])aab([^a-z]|$)/i,spendData=(items=[])=>({version:1,balance:{cents:0,date:'2026-01-01'},items,historyModel:{margin:{tx:[['2026-08-22',-10000,'','Transfer To AAB Fashion CommBank App'],['2026-08-25',-5000,'','Transfer To AAB Fashion'],['2026-09-23',-7000,'','Transfer To Other Supplier'],['2026-09-24',-3000,'','Fee to Baab Ltd'],['2026-09-26',2000,'','Refund AAB']]}}});
test('supplier spend: paid by month, AAB only, outgoing only',()=>{const s=supplierSpend(spendData(),aabRx,'2026-12-07',12);assert.equal(s.months.length,5);assert.deepEqual(s.months.map(r=>[r.month,r.paid]),[['2026-08',15000],['2026-09',0],['2026-10',0],['2026-11',0],['2026-12',0]]);assert.equal(s.paidTotal,15000);assert.equal(s.invoices,0);assert.equal(s.owing,0)});
test('supplier spend: invoiced by invoice date and owing from unpaid, ignoring review/other suppliers',()=>{const inv=(p)=>({id:p.reference,kind:'invoice',supplier:'AAB Fashion',reference:'X',cents:100000,date:'2026-10-20',invoiceDate:'2026-10-01',status:'confirmed',...p});const s=supplierSpend(spendData([inv({reference:'A'}),inv({reference:'B',status:'paid',paidDate:'2026-10-05',invoiceDate:'2026-09-02',cents:50000}),inv({reference:'C',status:'review'}),inv({reference:'D',supplier:'Other Co'})]),aabRx,'2026-12-07',12);const m=Object.fromEntries(s.months.map(r=>[r.month,r.invoiced]));assert.equal(m['2026-10'],100000);assert.equal(m['2026-09'],50000);assert.equal(s.owing,100000);assert.equal(s.oldest,'2026-10-01');assert.equal(s.invoices,2)});

const pvSource=APP.slice(APP.indexOf('function match('),APP.indexOf('const $='));const {parsePiercingKpi,piercingCompare}=await import('data:text/javascript;base64,'+Buffer.from(pvSource+'\nexport {parsePiercingKpi,piercingCompare}').toString('base64'));
const pvCell=v=>({t:'',v}),pvTable=(total,cust)=>[['Staff A','Piercing Customers','$ Total Piercing'].map(pvCell),['Person One',5,100].map(pvCell),['Person Two',3,60].map(pvCell),['Total',cust,total].map(pvCell)];
test('piercing KPI: reads the Total row, never staff rows',()=>{const r=parsePiercingKpi(pvTable(8744.5,91));assert.deepEqual(r,{cents:874450,customers:91});});
test('piercing KPI: missing columns or total row rejected',()=>{assert.throws(()=>parsePiercingKpi([[pvCell('x')]]));assert.throws(()=>parsePiercingKpi(pvTable(1,1).slice(0,3)));});
test('piercing compare: revenue vs AAB paid, invoices flag',()=>{const d={...spendData(),piercingRevenue:{version:1,months:[{key:'2026-09',cents:1000000,customers:90},{key:'2026-08',cents:800000,customers:80}]}};const c=piercingCompare(d,aabRx,'2026-12-07');assert.deepEqual(c.rows.map(r=>[r.month,r.revenue,r.paid]),[['2026-08',800000,15000],['2026-09',1000000,0]]);assert.equal(c.revenue,1800000);assert.equal(c.paid,15000);assert.equal(c.hasInvoices,false);const d2={...d,items:[{id:'a',kind:'invoice',supplier:'AAB Fashion',reference:'R',cents:60000,date:'2026-09-20',invoiceDate:'2026-09-10',status:'confirmed'}]};const c2=piercingCompare(d2,aabRx,'2026-12-07');assert.equal(c2.hasInvoices,true);assert.equal(c2.rows[1].invoiced,60000);});
test('piercing revenue validated server side',()=>{const ok={...predictionData,piercingRevenue:{version:1,months:[{key:'2026-07',cents:100,customers:2}]}};assert.doesNotThrow(()=>validate(ok));for(const bad of [{version:1,months:[{key:'July',cents:1,customers:1}]},{version:1,months:[{key:'2026-07',cents:1.5,customers:1}]},{version:1,months:[{key:'2026-07',cents:1,customers:1},{key:'2026-07',cents:2,customers:1}]},{version:2,months:[]}])assert.throws(()=>validate({...predictionData,piercingRevenue:bad}));});

const depositTileCode=APP.slice(APP.indexOf('function depositTile('),APP.indexOf('let marginMonth='));
const {depositTile}=await import('data:text/javascript;base64,'+Buffer.from('const dm=x=>x,esc=x=>x,money=x=>(x/100).toFixed(2);'+depositTileCode+'\nexport {depositTile};').toString('base64'));
test('monthly deposit tile uses existing imported totals without implying the funds were personal',()=>{
 const fixture=storedBankRows(model).map((r,i)=>i===0||i===9?{...r,reference:'Cash Deposit CBA ATM Example'}:r);
 const m=bankHistory([fixture]);
 const [aug,sep]=m.margin.months;
 assert.equal(aug.deposits,1000);assert.equal(sep.deposits,1000);
 const h=depositTile(sep);assert.match(h,/Own cash contributed/);assert.match(h,/Banked cash deposits, source unknown/);assert.match(h,/>10.00</);assert.match(h,/partial month/);
 assert.match(depositTile({...aug,deposits:0}),/>0.00</);
 assert.match(depositTile({...aug,deposits:undefined}),/Not available/);
});

test('average-per-week rows are visually distinct from the other rows',async()=>{
 const i=APP.indexOf('function avgWeek(');const src=APP.slice(i,APP.indexOf('\nfunction marginTile(',i));
 const {avgWeek}=await import('data:text/javascript;base64,'+Buffer.from('const money=c=>"$"+(c/100).toFixed(2);\n'+src+'\nexport {avgWeek};').toString('base64'));
 const h=avgWeek({start:'2026-04-01',end:'2026-09-29',sales:2600000},{cents:260000});
 assert.equal((h.match(/class="avgwk"/g)||[]).length,2);
 assert.doesNotMatch(h,/<i>/);
 assert.match(APP,/\.mtile tr\.avgwk td\{background:#e8f2e9;color:#225438/);
});

test('zero-value cost rows fade back and the bank+till line is the bold bottom line',async()=>{
 const i=APP.indexOf('function marginTile(');const src=APP.slice(i,APP.indexOf('function spanTiles(',i));
 const pre='const money=c=>"$"+(c/100).toFixed(2),dm=x=>x,esc=x=>x,drillRows=[],data={cashSales:{start:"2026-01-01",end:"2026-12-31"}},cashIn=()=>({cents:200000,covered:true}),avgWeek=()=>"",sundryFor=()=>0,sundryWeekly=()=>100000;\n';
 const {marginTile}=await import('data:text/javascript;base64,'+Buffer.from(pre+src+'\nexport {marginTile};').toString('base64'));
 const h=marginTile({start:'2026-01-01',end:'2026-06-30',sales:800000,suppliers:300000,rent:0,staff:0,insurance:0,marketing:0,royalty:0},'t','s',true);
 assert.match(h,/<tr class="drl zero" data-i=\d+>/,'a zero cost row is faded');
 assert.match(h,/<tr class="bigline"><th>Cash left \(bank \+ till\)<\/th>/,'the bank+till line carries the bold class');
 assert.match(h,/<tr class="bigline"><th>Cash left \(bank \+ till\)<\/th><th class="money (good|bad)">/,'it keeps the green/red figure');
 assert.match(APP,/\.mtile tfoot tr\.bigline th\{font-size:18px;font-weight:700/);
 assert.match(APP,/\.mtile tbody tr\.zero td,\.mtile tbody tr\.zero td\.muted\{color:#b9b2ab\}/);
 assert.ok(APP.includes('.mtile tr.avgwk td:first-child{white-space:normal}'),'narrow screens let the average label wrap so the tile fits');
});
