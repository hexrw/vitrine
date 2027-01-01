// A WebAssembly file taken as a file (`with { type: 'file' }`): its path, also in the compiled binary.
declare module '*.wasm' {
  const path: string;
  export default path;
}
