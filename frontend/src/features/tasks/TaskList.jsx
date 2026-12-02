import TaskActions from './TaskActions.jsx';

const dueDateFormatter = new Intl.DateTimeFormat('en-US', {
  dateStyle: 'medium',
  timeZone: 'UTC',
});

function TaskCell({ label, children }) {
  return (
    <td role="cell">
      <span className="cell-label" aria-hidden="true">{label}</span>
      {children}
    </td>
  );
}

export default function TaskList({
  tasks, onEdit, onDelete, onStatusChange, statusPending, statusFailure, refreshing,
}) {
  return (
    <table className="task-table" role="table" aria-labelledby="task-list-heading">
      <thead role="rowgroup">
        <tr role="row">
          {['Task', 'Status', 'Priority', 'Due date', 'Actions'].map((label) => (
            <th key={label} scope="col" role="columnheader">{label}</th>
          ))}
        </tr>
      </thead>
      <tbody role="rowgroup">
        {tasks.map((task) => (
          <tr key={task.id} role="row">
            <th scope="row" role="rowheader">
              <strong>{task.title}</strong>
              {task.description && <p className="task-description">{task.description}</p>}
            </th>
            <TaskCell label="Status">
              <span className="tag" data-status={task.status}>{task.status}</span>
            </TaskCell>
            <TaskCell label="Priority">
              <span className="tag" data-priority={task.priority}>{task.priority}</span>
            </TaskCell>
            <TaskCell label="Due date">
              {task.due_date ? (
                <time dateTime={task.due_date}>{dueDateFormatter.format(new Date(task.due_date))}</time>
              ) : '—'}
            </TaskCell>
            <TaskCell label="Actions">
              <TaskActions task={task} onEdit={onEdit} onDelete={onDelete}
                onStatusChange={onStatusChange} statusPending={statusPending}
                statusFailure={statusFailure?.taskId === task.id ? statusFailure : null}
                refreshing={refreshing} />
            </TaskCell>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
