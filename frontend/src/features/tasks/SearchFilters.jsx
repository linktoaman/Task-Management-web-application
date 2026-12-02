import { useId, useRef } from 'react';

import { DEFAULT_CRITERIA } from './taskApi.js';

export default function SearchFilters({ criteria, onChange, searchRef, onClear }) {
  const searchLabel = useId();
  const statusRef = useRef(null);
  const priorityRef = useRef(null);
  const { query, status, priority } = criteria;
  const chips = [
    { field: 'query', label: 'Title', value: query.trim() },
    { field: 'status', label: 'Status', value: status !== 'All' ? status : '' },
    { field: 'priority', label: 'Priority', value: priority },
  ].filter(({ value }) => value);

  function removeFilter(field) {
    const controls = { query: searchRef, status: statusRef, priority: priorityRef };
    onChange({ [field]: DEFAULT_CRITERIA[field] });
    controls[field].current.focus();
  }

  return (
    <div className="search-filters" role="search" aria-label="Search and filter tasks">
      <div className="search-fields">
        <div className="search-field">
          <label htmlFor={searchLabel}>Search by title</label>
          <div className="search-input">
            <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor"
              strokeWidth="2" strokeLinecap="round" width="18" height="18">
              <circle cx="10.5" cy="10.5" r="6.5" />
              <path d="m16 16 4 4" />
            </svg>
            <input id={searchLabel} ref={searchRef} type="search" placeholder="e.g. report"
              value={query} onChange={(event) => onChange({ query: event.target.value })} />
          </div>
        </div>
        <label className="search-field">
          Status
          <select ref={statusRef} value={status}
            onChange={(event) => onChange({ status: event.target.value })}>
            <option>All</option>
            <option>Active</option>
            <option>Completed</option>
          </select>
        </label>
        <label className="search-field">
          Priority
          <select ref={priorityRef} value={priority}
            onChange={(event) => onChange({ priority: event.target.value })}>
            <option value="">All priorities</option>
            <option>Low</option>
            <option>Medium</option>
            <option>High</option>
          </select>
        </label>
      </div>
      {chips.length > 0 && (
        <ul className="filter-chips" aria-label="Active search and filters">
          {chips.map(({ field, label, value }) => (
            <li key={field}>
              <button className="button filter-chip" type="button"
                aria-label={`Clear ${label}: ${value}`} onClick={() => removeFilter(field)}>
                <span>{label}: {value}</span><span aria-hidden="true">×</span>
              </button>
            </li>
          ))}
          <li><button className="button" type="button" onClick={onClear}>Clear all</button></li>
        </ul>
      )}
    </div>
  );
}
