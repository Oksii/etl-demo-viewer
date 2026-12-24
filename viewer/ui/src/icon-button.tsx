import clsx from 'clsx';
import type { ComponentProps } from 'react';

export function IconButton({ className, ...props }: ComponentProps<'button'> & { 'aria-label': string }) {
	return <button type="button" {...props} className={clsx('etlp-button etlp-icon-button', className)} />;
}
