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
