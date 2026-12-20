// Shared API validation error. League and game logic are private.
export class InputError extends Error {status:number;constructor(msg:string,status=400){super(msg);this.status=status}}
