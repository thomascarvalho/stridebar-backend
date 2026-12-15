// Vite's raw import: a fixture read as text.
declare module "*?raw" {
  const content: string;
  export default content;
}
