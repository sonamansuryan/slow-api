'use strict';

module.exports = {
  async up(queryInterface) {
    await queryInterface.addIndex('products', ['name', 'id'], { name: 'products_name_id' });
  },

  async down(queryInterface) {
    await queryInterface.removeIndex('products', 'products_name_id');
  },
};
