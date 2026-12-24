// The "Which plans work?" guide. Limits come from tests on real plans that were turned, shrunk and faded.
const outer = 'M12 10h60v44H12z', walls = `<path d="${outer}" stroke-width="5"/>`, inner = '<path d="M42 10v18M42 40v14M42 32H12" stroke-width="3.500"/>';
const faint = 'opacity=".28"';
const COLUMNS = [
  { title: 'Works well', icon: 'yes', color: 'var(--yes)', items: [
    [`${walls}${inner}<path d="M50 16h14v9H50zM18 40h12v9H18z"/>`, 'Thick, dark walls', 'Walls stand out from furniture and text. Black, mid grey, or two thin lines with a light fill all work.'],
    [`${walls}<path d="M42 10v18M42 40v14" stroke-width="3.500"/><path d="M4 10v44M12 60h60" stroke="var(--yes)"/>`, 'One floor, seen straight on', 'A screenshot or exported image, 500 pixels wide or more.'],
    [`${walls}${inner}<path d="M47 24h18M49 29h14M17 21h18M19 26h14" stroke-width="2.200"/>`, 'Printed names and sizes', 'Rooms are named and the real size is worked out for you.'],
    [`<rect x="12" y="10" width="60" height="44" fill="#e9d3ae" stroke="none"/>${walls}<path d="M18 38h20M18 43h20M18 48h20M18 33h20M18 28h20" stroke-width="2"/><rect x="50" y="22" width="13" height="25" rx="5" stroke-width="2"/>`, 'Coloured floors, stairs and gardens', 'Stairs, outside steps, garages, porches and gardens are built in 3D. Drawn beds and cars are ignored.'],
    [`<rect width="84" height="64" fill="#174a94" stroke="none"/><g stroke="#fff">${walls}${inner}</g>`, 'Classic white-on-blue blueprints', 'Light lines on a dark page are read too.'],
  ] },
  { title: 'Works with some fixing', icon: 'fix', color: 'var(--fix)', items: [
    ['<path d="M8 14h30v36H8zM46 14h30v36H46z" stroke-width="4"/><path d="M8 32h30M61 14v36" stroke-width="3"/><path d="M42 7h38v50H42z" stroke="var(--no)" stroke-dasharray="4 3"/>', 'Several floors in one picture', 'Side by side or one above the other. Click the floors in order, ground floor first, and the app stacks them. If it misses one, add it with the + button beside the plan.'],
    [`<path d="${outer}M42 10v18M42 40v14M42 32H12"/>`, 'Clean single-line sketches', 'Straight, dark lines work. Windows may need adding.'],
    [`<g transform="rotate(2.500 42 32)">${walls}${inner}</g>`, 'Slightly crooked scans', 'Up to about 2 degrees is fine. Check every wall.'],
    [`${walls}${inner}<path d="M51 27q0-5 5-5t5 4-5 6v2M56 38v1" stroke-width="2.500"/>`, 'No names or sizes printed', 'Rooms are guessed. Rename them, or use Fix with AI, and enter one real measurement.'],
  ] },
  { title: 'Does not work', icon: 'no', color: 'var(--no)', items: [
    ['<path d="M12 54V26L34 10h20a20 20 0 0 1 18 22v22z" stroke-width="5"/>', 'Long angled or curved walls', 'Only short angled walls with a door in them are found. Draw the others with the Wall tool.'],
    [`<g ${faint}>${walls}${inner}</g>`, 'Faint lines', 'Raise the contrast first, or scan it darker.'],
    [`<g transform="rotate(14 42 32) scale(.9) translate(5 4)">${walls}${inner}</g>`, 'Plans turned 5 degrees or more', 'Straighten the image first. Photos taken at an angle are unreliable.'],
    ['<path d="M13 12q30-4 58-1 3 22-1 43-28 3-57-1-3-20 0-41M41 11q2 9-1 17M41 40q-1 7 1 14M13 33q14-3 27 0" stroke-width="2"/>', 'Freehand drawings', 'Wobbly lines are not seen as walls.'],
    ['<path d="M24 6h26l12 12v40H24zM50 6v12h12"/><path d="M31 32h24M31 39h24M31 46h15" stroke-width="2.200"/>', 'PDF files', 'Take a screenshot of the page and use that.'],
  ] },
];
export const guideHtml = () => COLUMNS.map((c) => `<div class="col" style="--c:${c.color}"><h3><svg aria-hidden="true"><use href="#i-${c.icon}"/></svg>${c.title}</h3><ul>${c.items.map(([art, title, text]) => `<li><svg viewBox="0 0 84 64" aria-hidden="true">${art}</svg><span><strong>${title}</strong>${text}</span></li>`).join('')}</ul></div>`).join('');
