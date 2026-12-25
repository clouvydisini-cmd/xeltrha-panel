const STYLES: Record<string, { label: string; className: string }> = {
  node: { label: 'JS', className: 'egg-node' },
  next: { label: 'N', className: 'egg-next' },
  python: { label: 'Py', className: 'egg-python' },
  java: { label: 'Jv', className: 'egg-java' },
  ubuntu: { label: 'U', className: 'egg-ubuntu' },
  box: { label: '<>', className: 'egg-box' },
};

export function EggIcon({
  icon,
  size = 'md',
}: {
  icon?: string;
  size?: 'sm' | 'md' | 'lg';
}) {
  const style = STYLES[String(icon || 'box')] || STYLES.box;
  return (
    <div className={`egg-icon egg-icon-${size} ${style.className}`} aria-hidden="true">
      <span>{style.label}</span>
    </div>
  );
}

export function eggAccent(icon?: string): string {
  return (STYLES[String(icon || 'box')] || STYLES.box).className;
}
