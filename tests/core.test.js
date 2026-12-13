const fs=require('fs'), path=require('path');
// Core tests: file formats (CSV, JCAMP, SPC, XLSX…), processing, fitting, export round trips.
const JS=path.join(__dirname,'..','js'), DATA=path.join(__dirname,'data');
for (const f of ['core','io','proc','fit']) require(path.join(JS,f+'.js'));
const SS=globalThis.SS, M=SS.math, P=SS.proc, F=SS.fit, IO=SS.io;
let fails=0; const ok=(c,m)=>{ console.log((c?'OK  ':'FAIL')+' '+m); if(!c) fails++; };
(async()=>{
// 1) BEFORE.CSV (UTF-16, header, std dev)
for (const f of ['BEFORE.CSV','AFTER.CSV','example_spectrum.csv']) {
  const b=fs.readFileSync(path.join(DATA,f)); const ab=b.buffer.slice(b.byteOffset,b.byteOffset+b.length);
  const r=await IO.loadBuffer(f,ab);
  const s=r[0];
  console.log(f, r.length, s.name, s.xUnit, s.yUnit, s.x.length, s.x[0], s.x[s.x.length-1], 'sigma:', !!s.sigma, s.sigma&&s.sigma[0]);
}
// 2) decimal comma + semicolon + metadata header
const txt="Sample;Test\nDate;1.1.2024\n\nWavenumber [cm-1];%T;%T2\n4000,5;98,1;97\n3999,5;98,0;96\n3998,5;97,5;95\n3997,5;97,2;94\n";
let r=IO.parseDelimited(txt,'x.csv'); ok(r.length===2 && r[0].xUnit==='cm-1' && r[0].yUnit==='%T' && Math.abs(r[0].x[3]-4000.5)<1e-9 && r[0].meta.Sample==='Test','CSV desetinná čárka/středník/metadata: '+r.map(s=>s.name).join(' | '));
// whitespace
r=IO.parseDelimited("# comment\n400 0.1\n401 0.2\n402 0.25\n",'a.txt'); ok(r[0].x.length===3,'mezery + komentář');
// pairs (Cary)
r=IO.parseDelimited("S1,,S2,\nWavelength (nm),Abs,Wavelength (nm),Abs\n800,0.1,800,0.2\n799,0.11,799,0.21\n798,0.12,798,0.22\n\nMethod info,xx\n",'cary.csv');
ok(r.length===2 && r[0].name==='S1' && r[1].name==='S2' && r[0].xUnit==='nm' && r[0].yUnit==='A','Cary dvojice sloupců + metadata za daty: '+r.map(s=>s.name));
// 3) JCAMP compressed (DIFDUP) – known example from spec
const jdx=`##TITLE=test
##JCAMP-DX=4.24
##DATA TYPE=INFRARED SPECTRUM
##XUNITS=1/CM
##YUNITS=ABSORBANCE
##XFACTOR=1.0
##YFACTOR=0.001
##FIRSTX=1000
##LASTX=1019
##NPOINTS=20
##XYDATA=(X++(Y..Y))
1000@A0J0J0J0J0J0J0J0J0J0
1010J9%S9J0J0j1j1j1j1
##END=`;
// expected: 0,10,20,...,100 then  100+? let's compute: line1: @=0, A0=10, J0=+10 x9 -> 10..100 (11 values? @, A0, J0*9 = 11 values)
r=IO.parseJCAMP(jdx,'t.jdx'); console.log('JCAMP y:',Array.from(r[0].y).map(v=>+v.toFixed(3)).join(','), 'n=',r[0].x.length, r[0].xUnit, r[0].yUnit);
// standard example: AFFN
const jdx2="##TITLE=a\n##XUNITS=NANOMETERS\n##YUNITS=ABSORBANCE\n##FIRSTX=200\n##LASTX=204\n##NPOINTS=5\n##XYDATA=(X++(Y..Y))\n200 0.1 0.2 0.3\n203 0.4 0.5\n##END=";
r=IO.parseJCAMP(jdx2,'b.jdx'); ok(r[0].x.length===5 && Math.abs(r[0].y[4]-0.5)<1e-12 && r[0].xUnit==='nm','JCAMP AFFN');
// ASDF classic example from JCAMP spec (SQZ/DIF/DUP), with Y-check
const jdx3="##TITLE=c\n##FIRSTX=0\n##LASTX=9\n##NPOINTS=10\n##XYDATA=(X++(Y..Y))\n0@JJJJ\n5E%TJ\n##END=";
// line1: 0,1,2,3,4 (DIF) ; line2: check 5? -> '5' is X; 'E'=5 (check=last+? last=4 -> mismatch but we drop) ... 
r=IO.parseJCAMP(jdx3,'c.jdx'); console.log('JCAMP3 y:',Array.from(r[0].y).join(','));
// 4) SPC synthetic (new format, float, evenly spaced)
{
  const n=50; const buf=new ArrayBuffer(512+32+4*n); const dv=new DataView(buf); const u8=new Uint8Array(buf);
  u8[0]=0; u8[1]=0x4B; dv.setInt8(3,-128); dv.setInt32(4,n,true); dv.setFloat64(8,4000,true); dv.setFloat64(16,400,true); dv.setInt32(24,1,true); u8[28]=1; u8[29]=2;
  dv.setInt8(512+1,-128); for(let i=0;i<n;i++) dv.setFloat32(512+32+4*i, i/10, true);
  r=IO.parseSPC(buf,'t.spc'); ok(r[0].x.length===n && r[0].xUnit==='cm-1' && r[0].yUnit==='A' && r[0].x[0]===400 && Math.abs(r[0].y[0]-4.9)<1e-5,'SPC float, sestupná osa převrácena');
  // integer exponent
  const buf2=new ArrayBuffer(512+32+4*n); const dv2=new DataView(buf2); const u2=new Uint8Array(buf2);
  u2[1]=0x4B; dv2.setInt8(3,16); dv2.setInt32(4,n,true); dv2.setFloat64(8,200,true); dv2.setFloat64(16,249,true); dv2.setInt32(24,1,true); u2[28]=3;
  for(let i=0;i<n;i++) dv2.setInt32(512+32+4*i, i*65536, true); // value = i*2^16 * 2^(16-32) = i
  r=IO.parseSPC(buf2,'t2.spc'); ok(Math.abs(r[0].y[7]-7)<1e-9 && r[0].xUnit==='nm','SPC int32 s exponentem');
}
// 5) Fit accuracy: 3 overlapping peaks + linear bg + noise
{
  const x=M.linspace(1500,1800,601); const y=new Float64Array(x.length);
  const truth=[{shape:'gauss',c:1600,h:1.0,w:20},{shape:'lorentz',c:1630,h:0.6,w:15},{shape:'voigt',c:1700,h:0.8,w:12,wL:8}];
  truth.forEach(t=>F.addPeak(t.shape,t,x,y));
  let seed=1; const rnd=()=>{seed=(seed*16807)%2147483647; return seed/2147483647;};
  for(let i=0;i<x.length;i++) y[i]+=0.05+0.0002*(x[i]-1650)+(rnd()-0.5)*0.01;
  const model={range:[1500,1800],bg:{type:'linear',b:[0.05,0]},peaks:[{shape:'gauss',c:1595,h:0.8,w:30},{shape:'lorentz',c:1635,h:0.5,w:10},{shape:'voigt',c:1695,h:0.6,w:10,wL:10}]};
  const t0=Date.now(); const res=F.run(model,{x,y}); const dt=Date.now()-t0;
  console.log('fit',dt,'ms iter',res.stats.iter,'R2',res.stats.R2.toFixed(6),'conv',res.stats.converged);
  res.peaks.forEach((p,k)=>console.log('  peak',k+1,p.shape,Object.entries(p.vals).map(([a,b])=>a+'='+b.toFixed(3)+'±'+(p.se[a]||0).toExponential(1)).join(' '),'area',p.area.toFixed(3),'±',p.areaSE.toExponential(1)));
  ok(Math.abs(res.peaks[0].vals.c-1600)<0.5 && Math.abs(res.peaks[2].vals.wL-8)<1 && res.stats.R2>0.998,'vícepíkový fit s pozadím');
  // area check vs numerical integration of the component
  const comp=new Float64Array(20001); const xx=M.linspace(1000,2400,20001); F.addPeak('voigt',res.peaks[2].vals,xx,comp);
  ok(Math.abs(P.trapz(xx,comp)/res.peaks[2].area-1)<0.01,'plocha Voigtu analyticky vs. numericky: '+(P.trapz(xx,comp)).toFixed(4)+' vs '+res.peaks[2].area.toFixed(4));
  const cg=new Float64Array(20001); F.addPeak('pv',{c:1600,h:1,w:20,eta:0.3},xx,cg); ok(Math.abs(P.trapz(xx,cg)/F.area('pv',{h:1,w:20,eta:0.3})-1)<0.01,'plocha pseudo-Voigtu');
  // voigt -> gauss limit
  const a=new Float64Array(5), b=new Float64Array(5); const xs=[0,5,10,15,20];
  F.addPeak('voigt',{c:0,h:1,w:10,wL:1e-6},xs,a); F.addPeak('gauss',{c:0,h:1,w:10},xs,b);
  ok(a.every((v,i)=>Math.abs(v-b[i])<2e-3),'Voigt → Gauss limita: '+Array.from(a).map(v=>v.toFixed(4)));
  F.addPeak('voigt',{c:0,h:1,w:1e-4,wL:10},xs,a.fill(0)); F.addPeak('lorentz',{c:0,h:1,w:10},xs,b.fill(0));
  ok(a.every((v,i)=>Math.abs(v-b[i])<2e-3),'Voigt → Lorentz limita: '+Array.from(a).map(v=>v.toFixed(4)));
  // shared width
  model.shareW=true; model.peaks=[{shape:'gauss',c:1595,h:0.8,w:20},{shape:'gauss',c:1635,h:0.5,w:20},{shape:'gauss',c:1700,h:0.6,w:20}];
  const r2=F.run(model,{x,y}); ok(r2.peaks.every(p=>Math.abs(p.vals.w-r2.peaks[0].vals.w)<1e-12),'sdílená šířka');
  // guess
  const g=F.guess(x,y,[1500,1800],{shape:'gauss'}); console.log('guess:',g.map(p=>p.c.toFixed(1)+'/'+p.w.toFixed(1)).join(', '));
}
// 6) Baseline
{
  const x=M.linspace(400,4000,1801); const base=x.map(v=>0.1+0.00005*(v-400)+0.05*Math.sin(v/700));
  const y=base.slice(); F.addPeak('lorentz',{c:1700,h:1,w:20},x,y); F.addPeak('gauss',{c:2900,h:0.5,w:60},x,y); F.addPeak('gauss',{c:1100,h:0.7,w:40},x,y);
  for (const m of ['als','arpls','rubber','poly','rolling']) {
    const t0=Date.now(); const b=P.computeBaseline(x,y,{method:m,lambda:1e6,p:0.01,deg:4,radius:100});
    let err=0, n=0; for(let i=0;i<x.length;i++){ if(Math.abs(x[i]-1700)>150&&Math.abs(x[i]-2900)>250&&Math.abs(x[i]-1100)>200){err+=Math.abs(b[i]-base[i]);n++;} }
    console.log('  baseline',m.padEnd(8),'MAE mimo píky',(err/n).toFixed(4),Date.now()-t0,'ms');
  }
  const an=P.suggestAnchors(x,y,false,20); const b=P.computeBaseline(x,y,{method:'anchors',anchors:an,interp:'pchip'});
  ok(an.length>3 && b.length===x.length,'návrh kotev: '+an.length+' bodů');
  // %T with above
  const T=y.map(v=>100*Math.pow(10,-v)); const bt=P.computeBaseline(x,T,{method:'als',lambda:1e6,p:0.01,above:true});
  const corr=P.applyBaseline(T,bt,'divide','%T'); console.log('  %T po dělení – max',M.minmax(corr)[1].toFixed(2));
}
// 7) peaks
{
  const x=M.linspace(0,100,1001), y=new Float64Array(1001); F.addPeak('gauss',{c:30,h:1,w:4},x,y); F.addPeak('gauss',{c:60,h:0.5,w:6},x,y);
  const pk=P.findPeaks(x,y,{minProm:0.05}); ok(pk.length===2 && Math.abs(pk[0].x-30)<0.01 && Math.abs(pk[0].fwhm-4)<0.05,'hledání píků + FWHM: '+pk.map(p=>p.x.toFixed(3)+'/'+p.fwhm.toFixed(3)));
  const ig=P.integrate(x,y,20,40,'zero'); ok(Math.abs(ig.area-F.area('gauss',{h:1,w:4}))<0.01,'integrace: '+ig.area.toFixed(4));
}
// 8) SG smoothing preserves polynomial, derivative
{
  const x=M.linspace(0,10,101), y=x.map(v=>v*v); const d=P.derivative(x,y,1,11,3);
  ok(Math.abs(d[50]-10)<1e-6 && Math.abs(d[0]-0)<1e-6,'S-G derivace (i okraje): '+d[0].toFixed(4)+' '+d[50].toFixed(4));
}
// 9) conversions
ok(Math.abs(P.convertX([1000],'nm','cm-1')[0]-10000)<1e-9 && Math.abs(P.convertY([1],'A','%T')[0]-10)<1e-9,'převody');
// 10) export/import roundtrip JCAMP and CSV
{
  const s=SS.makeSpectrum({name:'rt',x:M.linspace(400,4000,1000),y:M.linspace(0,1,1000).map(v=>Math.sin(v*9)),xUnit:'cm-1',yUnit:'A'});
  const j=IO.exportJCAMP(s); const back=IO.parseJCAMP(j,'rt.jdx')[0]; ok(back.x.length===1000 && Math.abs(back.y[500]-s.y[500])<1e-6 && back.xUnit==='cm-1','JCAMP export → import');
  const c=IO.exportCSV([s],{delim:';',dec:','}); const b2=IO.parseDelimited(c,'rt.csv')[0]; ok(b2.x.length===1000 && Math.abs(b2.y[500]-s.y[500])<1e-6,'CSV (cz) export → import');
}
// 11) xlsx minimal via zip store (no compression) built by hand
console.log(fails? fails+' FAIL':'VŠE OK'); if (fails) process.exitCode=1;
})().catch(e=>{console.error(e);process.exit(1)});
