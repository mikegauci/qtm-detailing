"use client";

import { useLayoutEffect, useRef, useState } from "react";
import type { ComponentProps, KeyboardEvent, ReactNode } from "react";
import { useRouter } from "next/navigation";
import { cn } from "@/lib/utils";

type AdminDataTableProps = {
  children: ReactNode;
  emptyMessage?: ReactNode;
  isEmpty?: boolean;
  className?: string;
  /** Caps the height at this many body rows; the rest scroll under a sticky header. */
  maxRows?: number;
};

export function AdminDataTable({
  children,
  emptyMessage,
  isEmpty = false,
  className,
  maxRows,
}: AdminDataTableProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [maxHeight, setMaxHeight] = useState<number>();

  useLayoutEffect(() => {
    const el = ref.current;
    if (!maxRows || !el) return;
    const measure = () => {
      const rows = el.querySelectorAll("tbody > tr");
      if (rows.length <= maxRows) return setMaxHeight(undefined);
      const head = el.querySelector("thead")?.getBoundingClientRect().height ?? 0;
      let body = 0;
      for (let i = 0; i < maxRows; i++) body += rows[i].getBoundingClientRect().height;
      setMaxHeight(Math.ceil(head + body));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el.querySelector("table") ?? el);
    return () => observer.disconnect();
  }, [maxRows, children]);

  return (
    <div
      ref={ref}
      style={maxHeight ? { maxHeight } : undefined}
      className={cn(
        "overflow-x-auto rounded-xl border border-white/10",
        maxHeight && // Opaque match for the header's white/5 tint over the page, so rows don't show through.
          "overflow-y-auto [&_th]:sticky [&_th]:top-0 [&_th]:z-10 [&_th]:bg-[#131317]",
        className,
      )}
    >
      <table className="w-full text-sm">{children}</table>
      {isEmpty && emptyMessage ? (
        <p className="px-4 py-12 text-center text-sm text-white/50">
          {emptyMessage}
        </p>
      ) : null}
    </div>
  );
}

export function AdminTableHead({ children }: { children: ReactNode }) {
  return (
    <thead>
      <tr className="border-b border-white/10 bg-white/5 text-left text-white/60">
        {children}
      </tr>
    </thead>
  );
}

export function AdminTableHeaderCell({
  children,
  className,
  ...props
}: ComponentProps<"th"> & {
  children?: ReactNode;
}) {
  return (
    <th className={cn("px-4 py-3 font-medium", className)} {...props}>
      {children}
    </th>
  );
}

export function AdminTableRow({
  children,
  className,
  href,
}: {
  children: ReactNode;
  className?: string;
  href?: string;
}) {
  const router = useRouter();

  function handleNavigate() {
    if (href) router.push(href);
  }

  function handleKeyDown(event: KeyboardEvent<HTMLTableRowElement>) {
    if (!href) return;
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      router.push(href);
    }
  }

  return (
    <tr
      className={cn(
        "border-b border-white/5",
        href &&
          "cursor-pointer hover:bg-white/5 focus-visible:bg-white/5 focus-visible:outline-none",
        className,
      )}
      onClick={href ? handleNavigate : undefined}
      onKeyDown={href ? handleKeyDown : undefined}
      tabIndex={href ? 0 : undefined}
      role={href ? "link" : undefined}
    >
      {children}
    </tr>
  );
}

export function AdminTableCell({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return <td className={cn("px-4 py-3", className)}>{children}</td>;
}
