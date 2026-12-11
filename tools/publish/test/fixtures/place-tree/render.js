'use strict';
// Renders the Locations index for the benchmark campaign's location notes (plus nested and Overview-rooted places in
// its shape), the input the place-tree test compares against its saved output.
const fs = require('fs');
const path = require('path');
const matter = require('gray-matter');
const { renderLocationsPage } = require('../../../lib/templates/index-page');

const DIR = path.join(__dirname, '..', '..', '..', '..', '..', 'tests', 'benchmark-campaign', 'Locations');
function pages() {
  const out = fs.readdirSync(DIR).filter((f) => f.endsWith('.md')).sort().map((f) => {
    const { data, content } = matter(fs.readFileSync(path.join(DIR, f), 'utf8'));
    const title = f.replace(/\.md$/, '');
    return { title, displayTitle: title, outputPath: `locations/${title.toLowerCase().replace(/ /g, '-')}.html`, frontmatter: data, markdown: content };
  });
  const loc = (title, parent, type) => ({ title, displayTitle: title, outputPath: `locations/${title.toLowerCase().replace(/ /g, '-')}.html`,
    frontmatter: { type: 'location', location_type: type, ...(parent ? { parent_location: `[[${parent}]]` } : {}) }, markdown: '' });
  return out.concat([
    loc('Kingsport', 'Benchmark Overview', 'town'),
    loc('Harbour Ward', 'Kingsport', 'district'),
    loc('Fish Market', 'Harbour Ward', 'venue'),
    loc('Lost Cellar', 'Unpublished Inn', 'room'),
    loc('Self', 'Self', 'room'),
  ]);
}
const render = (opts = null) => renderLocationsPage(pages(), 'locations', {}, opts || { _isOverviewRef: (ref) => /\[\[Benchmark Overview\]\]/.test(String(ref)) });
module.exports = { render };
if (require.main === module) process.stdout.write(render());
