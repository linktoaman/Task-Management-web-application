import { renderToStaticMarkup } from 'react-dom/server';

import App from './App.jsx';

/** FEAT-000 TASK-001 AC-001: Renders the browser shell with no runtime configuration. */
test('renders the task management shell', () => {
  expect(renderToStaticMarkup(<App />)).toBe('<main><h1>Task Management</h1></main>');
});
