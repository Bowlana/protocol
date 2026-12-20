export const weekMs=604800000
export const weekStart=(now:number)=>Math.floor((now-345600000)/weekMs)*weekMs+345600000
