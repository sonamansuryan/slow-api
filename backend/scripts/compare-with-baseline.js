// Compares the data the API serves with a saved baseline: the full GET /api/dashboard response
// from before the optimization (README "Your task", requirement 6).
//
//   node scripts/compare-with-baseline.js <baseline.json> [API base URL, default http://localhost:4000]
//
// It reads every product (page by page if the API is paginated) and every owner (from
// GET /api/owners/:id, or from the product rows while they still carry their owner), and compares
// the fields the page shows. It lists the differences and exits with code 1 if there are any.
const fs = require('fs');

const PRODUCT_FIELDS = ['name', 'category', 'priceCents', 'stock', 'units', 'revenueCents', 'ownerId'];
const OWNER_FIELDS = ['name', 'company', 'email', 'phone', 'city', 'createdAt', 'productCount'];
const PAGE_SIZE = 100;
const MAX_LISTED = 20;

const [baselinePath, apiBase = 'http://localhost:4000'] = process.argv.slice(2);
const show = (value) => JSON.stringify(value);

async function getJson(path) {
  const response = await fetch(apiBase + path).catch((err) => {
    throw new Error(`GET ${apiBase}${path} failed: ${err.cause?.code ?? err.message}`);
  });
  if (!response.ok) throw new Error(`GET ${path} returned ${response.status}`);
  return response.json();
}

function productFields(product) {
  return {
    id: product.id,
    name: product.name,
    category: product.category,
    priceCents: product.priceCents,
    stock: product.stock,
    units: product.sales.units,
    revenueCents: product.sales.revenueCents,
    ownerId: product.owner ? product.owner.id : product.ownerId,
  };
}

function ownerFields(owner) {
  return Object.fromEntries(OWNER_FIELDS.map((field) => [field, owner[field]]));
}

// Every product, in the order the API returns them.
async function apiProducts() {
  const first = await getJson(`/api/dashboard?page=1&pageSize=${PAGE_SIZE}`);
  if (first.total === undefined) return first.products;
  const products = [...first.products];
  for (let page = 2; products.length < first.total; page++) {
    const { products: more } = await getJson(`/api/dashboard?page=${page}&pageSize=${PAGE_SIZE}`);
    if (more.length === 0) break;
    products.push(...more);
  }
  return products;
}

// Owners carried in the product rows: one entry per owner, and every copy must be the same.
function embeddedOwners(products, source, differences) {
  const owners = new Map();
  for (const { owner } of products) {
    const fields = ownerFields(owner);
    const first = owners.get(owner.id);
    if (!first) owners.set(owner.id, fields);
    else if (OWNER_FIELDS.some((field) => fields[field] !== first[field])) {
      differences.push(`${source}: owner ${owner.id} differs between its products`);
    }
  }
  return owners;
}

async function apiOwners(products, differences) {
  if (products.length > 0 && products[0].owner) return embeddedOwners(products, 'API', differences);
  const owners = new Map();
  for (const id of new Set(products.map((product) => product.ownerId))) {
    owners.set(id, ownerFields(await getJson(`/api/owners/${id}`)));
  }
  return owners;
}

function compareProducts(expected, actual, differences) {
  const actualById = new Map(actual.map((product) => [product.id, product]));
  if (actualById.size < actual.length) differences.push(`API: ${actual.length - actualById.size} products appear more than once`);
  for (const e of expected) {
    const a = actualById.get(e.id);
    if (!a) {
      differences.push(`product ${e.id}: missing`);
      continue;
    }
    for (const field of PRODUCT_FIELDS) {
      if (a[field] !== e[field]) differences.push(`product ${e.id} ${field}: expected ${show(e[field])}, got ${show(a[field])}`);
    }
  }
  const expectedIds = new Set(expected.map((product) => product.id));
  for (const a of actual) {
    if (!expectedIds.has(a.id)) differences.push(`product ${a.id}: not in the baseline`);
  }
  const moved = expected.filter((e, i) => actual[i]?.id !== e.id);
  if (moved.length > 0) {
    const i = expected.indexOf(moved[0]);
    differences.push(`order: ${moved.length} positions differ, the first is ${i + 1} (expected product ${moved[0].id}, got ${show(actual[i]?.id)})`);
  }
}

function compareOwners(expected, actual, differences) {
  for (const [id, e] of expected) {
    const a = actual.get(id);
    if (!a) {
      differences.push(`owner ${id}: missing`);
      continue;
    }
    for (const field of OWNER_FIELDS) {
      if (a[field] !== e[field]) differences.push(`owner ${id} ${field}: expected ${show(e[field])}, got ${show(a[field])}`);
    }
  }
  for (const id of actual.keys()) {
    if (!expected.has(id)) differences.push(`owner ${id}: not in the baseline`);
  }
}

async function main() {
  if (!baselinePath) {
    console.error('Usage: node scripts/compare-with-baseline.js <baseline.json> [API base URL]');
    process.exit(2);
  }
  const baseline = JSON.parse(fs.readFileSync(baselinePath, 'utf8'));
  const differences = [];
  const expectedOwners = embeddedOwners(baseline.products, 'baseline', differences);
  const products = await apiProducts();
  const actualOwners = await apiOwners(products, differences);
  compareProducts(baseline.products.map(productFields), products.map(productFields), differences);
  compareOwners(expectedOwners, actualOwners, differences);

  console.log(`products: ${products.length} from the API, ${baseline.products.length} in the baseline`);
  console.log(`owners: ${actualOwners.size} from the API, ${expectedOwners.size} in the baseline`);
  if (differences.length === 0) {
    console.log('no differences');
    return;
  }
  console.log(`${differences.length} ${differences.length === 1 ? 'difference' : 'differences'}:`);
  for (const difference of differences.slice(0, MAX_LISTED)) console.log(`  ${difference}`);
  if (differences.length > MAX_LISTED) console.log(`  ... and ${differences.length - MAX_LISTED} more`);
  process.exitCode = 1;
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
