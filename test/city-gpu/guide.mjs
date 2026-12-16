// The city guide's dusk facade, read from the guide's own text (docs/api/city.md, the districts' example): the city GPU
// suite's CG7 compiles and draws it on the device, DH16's device half, and DH16 (test/city-guide.test.mjs) checks that
// it is the example's own DUSK, character for character. A template literal in TypeScript reads CR LF as LF, so the
// text read here is too.

/** The WGSL of `export const DUSK = /* wgsl *\/ `…`;` in the guide's markdown; refused if absent or if it interpolates. */
export function duskFromGuide(markdown) {
    const found = [...markdown.matchAll(/export const DUSK = \/\* wgsl \*\/ `([^`]*)`;/g)];
    if (found.length !== 1) throw new Error(`docs/api/city.md holds ${found.length} DUSK facades; the districts' example holds one`);
    const wgsl = found[0][1].replace(/\r\n/g, '\n');
    if (wgsl.includes('${')) throw new Error('the guide\'s DUSK interpolates: CG7 reads it as written');
    return wgsl;
}

/** The guide's text: read from the file in Node, fetched beside the suite's page in a browser. */
export async function guideText() {
    const url = new URL('../../docs/api/city.md', import.meta.url);
    if (typeof document === 'undefined') return (await import('node:fs')).readFileSync(url, 'utf8');
    return (await fetch(url)).text();
}
