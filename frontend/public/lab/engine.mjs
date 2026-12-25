// Symmetric Prandtl lifting line. Odd Fourier modes on a half span.
export function wing(ar, taper, count=12) {
  const rows = Array.from({length:count},(_,i)=>{
    const t=(i+1)*Math.PI/(2*count)
    const chord=2*(1-(1-taper)*Math.cos(t))/(ar*(1+taper))
    return [...Array.from({length:count},(_,j)=>{
      const n=2*j+1
      return Math.sin(n*t)*(2/(Math.PI*chord)+n/Math.sin(t))
    }),1]
  })
  for(let i=0;i<count;i++){
    const pivot=rows[i][i]
    if(Math.abs(pivot)<1e-12) throw Error('Singular wing')
    rows[i]=rows[i].map(v=>v/pivot)
    rows.forEach((row,j)=>{
      if(j!==i) rows[j]=row.map((v,k)=>v-row[i]*rows[i][k])
    })
  }
  const a=rows.map(row=>row[count])
  const load=Array.from({length:41},(_,i)=>{
    const theta=Math.acos(i/40)
    return a.reduce((sum,v,j)=>sum+v*Math.sin((2*j+1)*theta),0)/a[0]
  })
  return {slope:Math.PI*ar*a[0],load,
    e:a[0]**2/a.reduce((s,v,j)=>s+(2*j+1)*v*v,0)}
}

export const defaults={mass:2.5,span:1.8,stall:10,energy:100,altitude:300}
export function performance(m,g,drag=1,eff=1,lift=1){
 const weight=m.mass*9.80665
 const rho=1.225*(1-2.25577e-5*m.altitude)**4.25588
 const stall=Math.sqrt(2*weight/(rho*g.area*1.35*lift))
 const q=.5*rho*g.speed**2
 const cl=weight/(q*g.area)
 const induced=cl**2/(Math.PI*g.ar*g.e)
 const force=q*((.013*g.area+.006)*drag+g.area*induced)
 const eta=Math.max(.4,.73-.002*(g.speed-16)**2)*.86*eff
 const power=force*g.speed/eta+6
 const minutes=48*m.energy/power
 return {stall,power,minutes,range:minutes*g.speed*.06,ld:weight/force,
   alpha:cl/g.slope*180/Math.PI,margin:Math.min(m.stall-stall,g.speed/1.3-stall)}
}

export function search(m,progress=()=>{}){
 const feasible=[], rejected={stall:0,cruise:0}
 const cache=new Map()
 for(let i=0;i<=16;i++){
  const span=m.span*(.6+i*.025)
  for(const ar of [5,6,7,8,9,10,11,12,14])
   for(const taper of [.4,.6,.8,1]){
    const key=ar+':'+taper
    if(!cache.has(key)) cache.set(key,wing(ar,taper))
    const shape=cache.get(key)
    for(let speed=10;speed<=24;speed+=2){
     const g={span,ar,taper,speed,area:span**2/ar,...shape}
     const p=performance(m,g)
     if(p.stall>m.stall) rejected.stall++
     else if(p.margin<0) rejected.cruise++
     else feasible.push({...g,...p})
    }
   }
  progress((i+1)/17)
 }
 feasible.sort((a,b)=>a.span-b.span || b.minutes-a.minutes)
 const front=[]
 for(const g of feasible)
  if(!front.length || g.minutes>front.at(-1).minutes) front.push(g)
 return {feasible,front,rejected}
}
