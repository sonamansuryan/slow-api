const { fn, col, literal } = require('sequelize');
const { Owner, Product, Sale } = require('../models');

async function getDashboard() {
  const products = await Product.findAll({
    attributes: ['id', 'ownerId', 'name', 'category', 'priceCents', 'stock'],
    order: [['name', 'ASC'], ['id', 'ASC']],
    raw: true,
  });

  const salesRows = await Sale.findAll({
    attributes: ['productId', [fn('SUM', col('quantity')), 'units'], [fn('SUM', literal('quantity * price_cents')), 'revenueCents']],
    group: ['productId'],
    raw: true,
  });
  const salesByProduct = {};
  for (const row of salesRows) salesByProduct[row.productId] = row;

  const rows = [];
  for (const product of products) {
    const sales = salesByProduct[product.id];

    rows.push({
      id: product.id,
      name: product.name,
      category: product.category,
      priceCents: product.priceCents,
      stock: product.stock,
      ownerId: product.ownerId,
      sales: {
        units: Number(sales ? sales.units : 0),
        revenueCents: Number(sales ? sales.revenueCents : 0),
      },
    });
  }

  return { updatedAt: new Date().toISOString(), products: rows };
}

async function getOwner(id) {
  const owner = await Owner.findByPk(id, {
    attributes: ['id', 'name', 'company', 'email', 'phone', 'city', 'createdAt'],
    raw: true,
  });
  if (!owner) return null;

  const productCount = await Product.count({ where: { ownerId: id } });
  return { ...owner, productCount };
}

module.exports = { getDashboard, getOwner };
