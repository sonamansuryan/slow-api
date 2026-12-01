import OwnerDetails from './OwnerDetails.jsx';

const money = (cents) => (cents / 100).toFixed(2);

export default function ProductRow({ product, open, onToggle, updatedAt }) {
  return (
    <>
      <tr className={open ? 'product open' : 'product'} onClick={onToggle}>
        <td>{product.name}</td>
        <td>{product.category}</td>
        <td className="num">{money(product.priceCents)}</td>
        <td className="num">{product.stock}</td>
        <td className="num">{product.sales.units}</td>
        <td className="num">{money(product.sales.revenueCents)}</td>
      </tr>
      {open && (
        <tr className="owner">
          <td colSpan={6}>
            <OwnerDetails ownerId={product.ownerId} updatedAt={updatedAt} />
          </td>
        </tr>
      )}
    </>
  );
}
