import {cn} from '@/lib/utils';

const shortDateFormat = new Intl.DateTimeFormat('es-CL', {day: 'numeric', month: 'short'});

export function ListItemDate({date, fallback}) {
  // A calendar day must stay the same even when the viewer is west of UTC.
  const timestamp = Date.parse(/^\d{4}-\d{2}-\d{2}$/.test(date) ? `${date}T00:00:00` : date);
  if (!Number.isFinite(timestamp)) return fallback ? <span className="list-item-date">{fallback}</span> : null;

  return <time className="list-item-date" dateTime={date}>{shortDateFormat.format(timestamp)}</time>;
}

export function ListItem({as: Row = 'li', className, contentClassName, href, onClick, label, controlRef, current, icon, title, detail, end, endClassName, actions}) {
  const Control = href ? 'a' : 'button';

  return (
    <Row className={className}>
      <Control
        ref={controlRef}
        className={cn('list-item-main', contentClassName)}
        href={href}
        type={href ? undefined : 'button'}
        onClick={onClick}
        aria-label={label}
        aria-current={current}
      >
        {icon && <span className="list-item-icon" aria-hidden="true">{icon}</span>}
        <span className="list-item-copy">
          <strong>{title}</strong>
          {detail && <span className="list-item-detail">{detail}</span>}
        </span>
        {end && <span className={cn('list-item-end', endClassName)}>{end}</span>}
      </Control>
      {actions}
    </Row>
  );
}
