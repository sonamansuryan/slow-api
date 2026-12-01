'use strict';

module.exports = {
  async up(queryInterface) {
    await queryInterface.addIndex('sales', ['product_id'], { name: 'sales_product_id' });
  },

  async down(queryInterface) {
    await queryInterface.removeIndex('sales', 'sales_product_id');
  },
};
