import { useState } from "react";

export type TableSort<Column extends string> = { column: Column; order: "asc" | "desc" };

/** Which column sorts a table. `sortBy` is for a click on a heading: a second one turns the order around. */
export function useTableSort<Column extends string>(initial: TableSort<Column>) {
  const [sort, setSort] = useState(initial);

  function sortBy(column: Column): void {
    setSort({ column, order: sort.column === column && sort.order === "asc" ? "desc" : "asc" });
  }

  return { sort, sortBy };
}
