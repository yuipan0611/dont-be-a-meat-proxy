// Node's JSON.parse converts a Buffer argument to a string first; the release code relies on that.
declare global {
  interface JSON {
    parse(text: string | Buffer, reviver?: (this: any, key: string, value: any) => any): any;
  }
}
export {};
