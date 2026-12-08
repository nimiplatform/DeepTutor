"use client";

export default function NimiConnectionControl({
  collapsed = false,
}: {
  collapsed?: boolean;
}) {
  return (
    <div className={`flex w-full items-center ${collapsed ? "justify-center" : "px-2 py-1"}`}>
      <nimi-status-pill variant={collapsed ? "icon" : "pill"} align="start" />
    </div>
  );
}
