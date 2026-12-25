// @vitest-environment jsdom
import { describe, expect, it, vi, afterEach, beforeEach } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';

vi.mock('next/navigation', () => ({ usePathname: () => '/', useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock('next/link', () => ({ default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a> }));

import { Sidebar } from '@/components/shell/Sidebar';

afterEach(cleanup);
beforeEach(() => { localStorage.clear(); });

const areas = [{ id: 'a', name: 'Business', slug: 'business', color: '#6366f1' }];
describe('Sidebar collapse', () => {
  it('collapses and expands from the bottom arrow, and remembers it', () => {
    render(<Sidebar areas={areas} />);
    expect(screen.getByText('Business')).toBeTruthy();
    fireEvent.click(screen.getByLabelText('Collapse sidebar'));
    expect(screen.queryByText('Business')).toBeNull();
    expect(screen.getByLabelText('Business')).toBeTruthy(); // icon rail keeps accessible names
    expect(localStorage.getItem('lifeos:sidebar:collapsed')).toBe('1');
    fireEvent.click(screen.getByLabelText('Expand sidebar'));
    expect(screen.getByText('Business')).toBeTruthy();
  });
  it('starts collapsed when you left it collapsed', () => {
    localStorage.setItem('lifeos:sidebar:collapsed', '1');
    render(<Sidebar areas={areas} />);
    expect(screen.queryByText('Business')).toBeNull();
  });
});
