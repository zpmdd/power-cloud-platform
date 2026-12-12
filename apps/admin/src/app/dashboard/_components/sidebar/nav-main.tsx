"use client";
import { useLayoutEffect, useRef } from "react";

import Link from "next/link";

import { ChevronDown } from "lucide-react";

import { useSidebar } from "@/components/ui/sidebar";

import { sidebarItems } from "../workspace/navigation";
import { useWorkspace } from "../workspace/workspace";
import styles from "./sidebar.module.css";

export function NavMain() {
  const { path, folded, toggleGroup } = useWorkspace();
  const { setOpenMobile } = useSidebar();
  const menu = useRef<HTMLElement>(null);
  const marker = useRef<HTMLDivElement>(null);

  // Keep one indicator mounted so a new destination can interrupt an in-flight transition.
  useLayoutEffect(() => {
    const nav = menu.current;
    const mark = marker.current;
    if (!nav || !mark) return;
    const group = sidebarItems.find(({ items }) => items.some(({ id }) => path === `/dashboard/${id}`));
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
  }, [path, folded]);

  return (
    <nav ref={menu} className={styles.menu} aria-label="工作台导航">
      <div ref={marker} aria-hidden="true" className={styles.marker} hidden />
      {sidebarItems.map(({ id, label, items }) => {
        const open = !folded.includes(id);
        const active = items.some((item) => path === `/dashboard/${item.id}`);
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
              <span className={styles.short}>{label.slice(0, 2)}</span>
              <span className={styles.arrow}>
                <ChevronDown className="size-3.5" />
              </span>
            </button>
            {open &&
              items.map(({ id, title, short, icon: Icon }) => {
                const url = `/dashboard/${id}`;
                return (
                  <div key={id} className={styles.row} data-selected={url === path}>
                    <Link
                      href={url}
                      className={styles.target}
                      aria-current={url === path ? "page" : undefined}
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
