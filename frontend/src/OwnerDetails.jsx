import { useEffect, useState } from 'react';

export default function OwnerDetails({ ownerId, updatedAt }) {
  const [result, setResult] = useState(null);

  // Load the owner when the row opens and again after every dashboard reload (a new updatedAt),
  // so the details stay as current as the list. Aborting drops the answer for a closed row.
  useEffect(() => {
    const controller = new AbortController();
    fetch(`/api/owners/${ownerId}`, { signal: controller.signal })
      .then((response) => {
        if (!response.ok) throw new Error(`Request failed with status ${response.status}`);
        return response.json();
      })
      .then((owner) => setResult({ ownerId, owner }))
      .catch((err) => {
        if (err.name !== 'AbortError') setResult({ ownerId, error: err.message });
      });
    return () => controller.abort();
  }, [ownerId, updatedAt]);

  if (!result || result.ownerId !== ownerId) return 'Loading...';
  if (result.error) return `Error: ${result.error}`;

  const { owner } = result;
  return (
    <dl>
      <dt>Owner</dt>
      <dd>{owner.name}</dd>
      <dt>Company</dt>
      <dd>{owner.company}</dd>
      <dt>Email</dt>
      <dd>{owner.email}</dd>
      <dt>Phone</dt>
      <dd>{owner.phone}</dd>
      <dt>City</dt>
      <dd>{owner.city}</dd>
      <dt>Owner since</dt>
      <dd>{new Date(owner.createdAt).toLocaleDateString()}</dd>
      <dt>Products</dt>
      <dd>{owner.productCount}</dd>
    </dl>
  );
}
