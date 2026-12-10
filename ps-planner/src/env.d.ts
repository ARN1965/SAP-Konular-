declare const __BUILD__: string;

declare module '*?b64' {
  const base64: string;
  export default base64;
}

declare module '*?raw' {
  const text: string;
  export default text;
}
