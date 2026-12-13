import { describe, it, expect, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import { SettingsSection } from '../components/settings-section.js';

describe('SettingsSection', () => {
  afterEach(() => {
    cleanup();
  });

  it('renders title correctly', () => {
    render(
      <SettingsSection title="General Settings">
        <div>Content</div>
      </SettingsSection>,
    );

    expect(screen.getByText('General Settings')).toBeInTheDocument();
  });

  it('uses the heading type role for the section title', () => {
    render(
      <SettingsSection title="Library Settings">
        <div>Content</div>
      </SettingsSection>,
    );

    const title = screen.getByRole('heading', { name: 'Library Settings' });
    expect(title).toHaveClass('type-heading');
    expect(title).not.toHaveClass('type-title');
  });

  it('titles the section one level under the page h1, so heading order stays sequential', () => {
    render(
      <SettingsSection title="Library Settings">
        <div>Content</div>
      </SettingsSection>,
    );

    expect(screen.getByRole('heading', { name: 'Library Settings', level: 2 })).toBeInTheDocument();
  });

  it('Given a section header, Then the heading wraps the toggle and the toggle holds no heading (DESIGN.md §4)', () => {
    render(
      <SettingsSection title="Downloads" collapsed>
        <div>Body</div>
      </SettingsSection>,
    );

    const heading = screen.getByRole('heading', { name: 'Downloads', level: 2 });
    const toggle = screen.getByRole('button', { name: 'Downloads' });
    expect(heading).toContainElement(toggle);
    expect(toggle.querySelector('h1, h2, h3, h4, h5, h6, [role="heading"]')).toBeNull();
    // The heading stays static: the expanded state lives on the button alone.
    expect(heading).not.toHaveAttribute('aria-expanded');
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
  });

  it('Given several sections, Then heading navigation lists them in page order', () => {
    render(
      <>
        <SettingsSection title="Appearance">
          <div>Body</div>
        </SettingsSection>
        <SettingsSection title="Downloads" collapsed>
          <div>Body</div>
        </SettingsSection>
        <SettingsSection title="Danger zone" danger>
          <div>Body</div>
        </SettingsSection>
      </>,
    );

    expect(screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)).toEqual([
      'Appearance',
      'Downloads',
      'Danger zone',
    ]);
  });

  it('Given a collapsed section, When it opens, Then the toggle names the body it controls', () => {
    render(
      <SettingsSection title="Folding" collapsed>
        <button type="button">Inside</button>
      </SettingsSection>,
    );
    const toggle = screen.getByRole('button', { name: 'Folding' });
    // Nothing is mounted yet, so there is no id to point at.
    expect(toggle).not.toHaveAttribute('aria-controls');

    fireEvent.click(toggle);
    const controlled = document.getElementById(toggle.getAttribute('aria-controls')!);
    expect(controlled).toContainElement(screen.getByRole('button', { name: 'Inside' }));

    // Closed again, the body stays mounted (inert) so the reference stays valid.
    fireEvent.click(toggle);
    expect(document.getElementById(toggle.getAttribute('aria-controls')!)).toBe(controlled);
  });

  it('Given a section open from the start, Then the toggle controls the body until it folds away', () => {
    render(
      <SettingsSection title="Appearance">
        <div>Body</div>
      </SettingsSection>,
    );
    const toggle = screen.getByRole('button', { name: 'Appearance' });
    expect(document.getElementById(toggle.getAttribute('aria-controls')!)).toHaveTextContent(
      'Body',
    );

    fireEvent.click(toggle);
    expect(toggle).not.toHaveAttribute('aria-controls');
  });

  it('renders children correctly', () => {
    render(
      <SettingsSection title="Settings">
        <p>Child content</p>
      </SettingsSection>,
    );

    expect(screen.getByText('Child content')).toBeInTheDocument();
  });

  it('displays description when provided', () => {
    render(
      <SettingsSection title="Settings" description="This is a description">
        <div>Content</div>
      </SettingsSection>,
    );

    expect(screen.getByText('This is a description')).toBeInTheDocument();
  });

  it('does not display description when not provided', () => {
    render(
      <SettingsSection title="Settings">
        <div>Content</div>
      </SettingsSection>,
    );

    expect(screen.queryByText(/description/i)).not.toBeInTheDocument();
  });

  it('applies danger styling when danger prop is true', () => {
    const { container } = render(
      <SettingsSection title="Danger Zone" danger>
        <div>Content</div>
      </SettingsSection>,
    );

    expect(container.querySelector('.border-destructive\\/40')).toBeTruthy();
  });

  it('does not apply danger styling when danger prop is false', () => {
    const { container } = render(
      <SettingsSection title="Normal Section" danger={false}>
        <div>Content</div>
      </SettingsSection>,
    );

    expect(container.querySelector('.border-destructive\\/40')).toBeNull();
  });

  it('has proper accessibility attributes', () => {
    render(
      <SettingsSection title="Accessible Section">
        <div>Content</div>
      </SettingsSection>,
    );

    const button = screen.getByRole('button');
    expect(button).toHaveAttribute('aria-expanded');
  });

  it('applies danger text color to title when danger prop is true', () => {
    render(
      <SettingsSection title="Danger Zone" danger>
        <div>Content</div>
      </SettingsSection>,
    );

    const title = screen.getByText('Danger Zone');
    expect(title).toHaveClass('text-destructive');
  });

  it('renders collapsed when collapsed prop is true', () => {
    render(
      <SettingsSection title="Collapsed Section" collapsed>
        <div>Hidden content</div>
      </SettingsSection>,
    );

    expect(screen.queryByText('Hidden content')).not.toBeInTheDocument();
    expect(screen.getByRole('button')).toHaveAttribute('aria-expanded', 'false');
  });

  it('Given a collapsed section, When it is opened and closed, Then the body mounts once, eases via data-open and is inert while closed', () => {
    render(
      <SettingsSection title="Folding" collapsed>
        <button type="button">Inside</button>
      </SettingsSection>,
    );
    const toggle = screen.getByRole('button', { name: 'Folding' });
    expect(screen.queryByRole('button', { name: 'Inside' })).not.toBeInTheDocument();

    fireEvent.click(toggle);
    const inside = screen.getByRole('button', { name: 'Inside' });
    const region = inside.closest('[data-open]')!;
    expect(region).toHaveAttribute('data-open', 'true');
    expect(inside.closest('[inert]')).toBeNull();
    expect(toggle).toHaveAttribute('aria-expanded', 'true');

    fireEvent.click(toggle);
    // Still mounted so the height can ease down, but out of the tab order and the a11y tree.
    expect(screen.getByRole('button', { name: 'Inside', hidden: true })).toBe(inside);
    expect(region).toHaveAttribute('data-open', 'false');
    expect(inside.closest('[inert]')).not.toBeNull();
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
  });

  it('Given a section that is not collapsible, Then its body renders in plain flow, with no easing wrapper', () => {
    const { container } = render(
      <SettingsSection title="Always open">
        <div>Body</div>
      </SettingsSection>,
    );

    expect(screen.getByText('Body')).toBeInTheDocument();
    // The easing wrapper starts at 0fr via @starting-style: on a section that is open from the
    // start it would grow in on every page load, and its overflow-hidden would clip the body.
    expect(container.querySelector('[data-open]')).toBeNull();
    expect(container.querySelector('.collapsible-grid')).toBeNull();
    expect(container.querySelector('[inert]')).toBeNull();
  });

  it('Given a section that is open from the start, When its header is pressed, Then the body folds and returns', () => {
    render(
      <SettingsSection title="Appearance">
        <div>Body</div>
      </SettingsSection>,
    );
    const toggle = screen.getByRole('button', { name: 'Appearance' });
    expect(toggle).toHaveAttribute('aria-expanded', 'true');

    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText('Body')).not.toBeInTheDocument();

    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText('Body')).toBeInTheDocument();
  });

  it('children are visible by default when not collapsed', () => {
    render(
      <SettingsSection title="Expanded Section">
        <div>Visible content</div>
      </SettingsSection>,
    );

    expect(screen.getByText('Visible content')).toBeInTheDocument();
  });

  it('shows chevron icons when collapsed prop is true', () => {
    render(
      <SettingsSection title="Section with Chevron" collapsed>
        <div>Content</div>
      </SettingsSection>,
    );

    const svgElements = document.querySelectorAll('svg');
    expect(svgElements.length).toBeGreaterThan(0);
  });
});
