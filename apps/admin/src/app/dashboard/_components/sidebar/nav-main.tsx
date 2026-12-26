"use client";
import { useLayoutEffect, useRef } from "react";

import Link from "next/link";

import { ChevronDown } from "lucide-react";

import { useSidebar } from "@/components/ui/sidebar";

import { useMenuWorkspace } from "../workspace/menu-application";
import { shortGroupLabel } from "../workspace/navigation";
import styles from "./sidebar.module.css";

export function NavMain() {
  const { current, groups, folded, toggleGroup } = useMenuWorkspace();
  const { setOpenMobile } = useSidebar();
  const menu = useRef<HTMLElement>(null);
  const marker = useRef<HTMLDivElement>(null);

  // Keep one indicator mounted so a new destination can interrupt an in-flight transition.
  useLayoutEffect(() => {
    const nav = menu.current;
    const mark = marker.current;
    if (!nav || !mark) return;
    const group = groups.find(({ items }) => current && items.includes(current));
    const collapsed = group && folded.includes(group.id);
    const target = nav.querySelector<HTMLElement>(
      collapsed ? 'button[data-selected="true"]' : 'div[data-selected="true"]',
    );
    if (!target) {
      mark.hidden = true;
      return;
    }
    function place() {
      if (!nav || !mark || !target) return;
      const a = nav.getBoundingClientRect();
      const b = target.getBoundingClientRect();
      mark.hidden = false;
      mark.style.height = `${b.height}px`;
      mark.style.transform = `translate3d(0,${b.top - a.top}px,0)`;
    }
    place();
    const observer = new ResizeObserver(place);
    observer.observe(nav);
    observer.observe(target);
    const scroller = nav.parentElement;
    if (scroller) {
      const { top, bottom } = scroller.getBoundingClientRect();
      const box = target.getBoundingClientRect();
      if (box.top < top || box.bottom > bottom) scroller.scrollTop += box.top - top - scroller.clientHeight / 2;
    }
    return () => observer.disconnect();
  }, [current, groups, folded]);

  return (
    <nav ref={menu} className={styles.menu} aria-label="工作台导航">
      <div ref={marker} aria-hidden="true" className={styles.marker} hidden />
      {!groups.length && (
        <span role="status" className="text-muted-foreground block p-2 text-xs [overflow-wrap:anywhere]">
          正在核对本机导航…
        </span>
      )}
      {groups.map(({ id, label, items }) => {
        const open = !folded.includes(id);
        const active = current && items.includes(current);
        return (
          <div key={id} className={styles.group}>
            <button
              type="button"
              className={styles.heading}
              onClick={() => toggleGroup(id)}
              aria-label={label}
              title={label}
              aria-expanded={open}
              data-selected={!open && active}
            >
              <span className={styles.long}>{label}</span>
              <span className={styles.short}>{shortGroupLabel(label)}</span>
              <span className={styles.arrow}>
                <ChevronDown className="size-3.5" />
              </span>
            </button>
            {open &&
              items.map(({ id, url, title, short, icon: Icon }) => {
                return (
                  <div key={id} className={styles.row} data-selected={url === current?.url}>
                    <Link
                      href={url}
                      className={styles.target}
                      aria-current={url === current?.url ? "page" : undefined}
                      aria-label={title}
                      title={title}
                      onClick={() => setOpenMobile(false)}
                    >
                      <Icon />
                      <span className={styles.long}>{title}</span>
                      <span className={styles.short}>{short}</span>
                    </Link>
                  </div>
                );
              })}
          </div>
        );
      })}
    </nav>
  );
}
