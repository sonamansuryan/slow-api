import { useEffect, useState } from 'react';
import ProductRow from './ProductRow.jsx';

const REFRESH_MS = 15000;

export default function App() {
  const [products, setProducts] = useState([]);
  const [updatedAt, setUpdatedAt] = useState(null);
  const [error, setError] = useState(null);
  const [openId, setOpenId] = useState(null);
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [pageCount, setPageCount] = useState(1);

  useEffect(() => {
    // Aborting on a page change (or unmount) drops the answers for a page the user has left.
    const controller = new AbortController();

    async function load() {
      try {
        const response = await fetch(`/api/dashboard?page=${page}`, { signal: controller.signal });
        if (!response.ok) throw new Error(`Request failed with status ${response.status}`);
        const data = await response.json();
        setProducts(data.products);
        setUpdatedAt(data.updatedAt);
        setTotal(data.total);
        setPageCount(Math.max(1, Math.ceil(data.total / data.pageSize)));
        setError(null);
      } catch (err) {
        if (err.name !== 'AbortError') setError(err.message);
      }
    }

    load();
    const timer = setInterval(load, REFRESH_MS);
    return () => {
      clearInterval(timer);
      controller.abort();
    };
  }, [page]);

  let status = 'Loading...';
  if (error) status = `Error: ${error}`;
  else if (updatedAt) status = `${total} products, updated ${new Date(updatedAt).toLocaleTimeString()}`;

  return (
    <main>
      <header>
        <h1>Product dashboard</h1>
        <span className="status">{status}</span>
        <nav className="pager" aria-label="Pages">
          <button type="button" onClick={() => setPage(page - 1)} disabled={page <= 1}>
            Previous
          </button>
          <span>
            Page {page} of {pageCount}
          </span>
          <button type="button" onClick={() => setPage(page + 1)} disabled={page >= pageCount}>
            Next
          </button>
        </nav>
      </header>
      <table>
        <thead>
          <tr>
            <th>Product</th>
            <th>Category</th>
            <th className="num">Price</th>
            <th className="num">Stock</th>
            <th className="num">Units sold</th>
            <th className="num">Revenue</th>
          </tr>
        </thead>
        <tbody>
          {products.map((product) => (
            <ProductRow
              key={product.id}
              product={product}
              open={openId === product.id}
              onToggle={() => setOpenId(openId === product.id ? null : product.id)}
              updatedAt={updatedAt}
            />
          ))}
        </tbody>
      </table>
    </main>
  );
}
