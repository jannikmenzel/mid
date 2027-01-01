import { useState } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import { Field, SuggestInput, TagInput } from "./ui";

function Tags() {
  const [value, setValue] = useState(["home"]);
  return <TagInput value={value} onChange={setValue} suggestions={["home", "garden", "work"]} />;
}

it("offers tags in its own list", () => {
  const { container } = render(<Tags />);
  const field = screen.getByRole("combobox");
  expect(container.querySelector("datalist")).toBeNull();
  fireEvent.click(field);
  expect(screen.getAllByRole("option").map((row) => row.textContent)).toEqual(["garden", "work"]);
  fireEvent.click(screen.getByRole("option", { name: "work" }));
  expect(screen.getByRole("button", { name: "Remove work" })).toBeTruthy();
  expect(screen.queryByRole("option")).toBeNull();
  fireEvent.change(field, { target: { value: "gar" } });
  fireEvent.keyDown(field, { key: "ArrowDown" });
  expect(field.getAttribute("aria-activedescendant")).toBe(screen.getByRole("option", { selected: true }).id);
  fireEvent.keyDown(field, { key: "Enter" });
  expect(screen.getByRole("button", { name: "Remove garden" })).toBeTruthy();
  fireEvent.change(field, { target: { value: "wo" } });
  fireEvent.change(field, { target: { value: "new" } });
  fireEvent.keyDown(field, { key: "Enter" });
  expect(screen.getByRole("button", { name: "Remove new" })).toBeTruthy();
});

function Kind() {
  const [value, setValue] = useState("Invoice");
  return (
    <Field label="Kind">
      <SuggestInput value={value} onChange={setValue} options={["Invoice", "Quote", "Receipt"]} />
    </Field>
  );
}

it("suggests texts and still takes own ones", () => {
  render(<Kind />);
  const field = screen.getByRole("combobox", { name: "Kind" }) as HTMLInputElement;
  const options = () => screen.queryAllByRole("option").map((row) => row.textContent);
  fireEvent.click(field);
  expect(options()).toEqual(["Quote", "Receipt"]);
  fireEvent.change(field, { target: { value: "re" } });
  expect(options()).toEqual(["Receipt"]);
  fireEvent.click(screen.getByRole("option", { name: "Receipt" }));
  expect([field.value, options()]).toEqual(["Receipt", []]);
  fireEvent.change(field, { target: { value: "Reminder" } });
  fireEvent.keyDown(field, { key: "Enter" });
  expect(field.value).toBe("Reminder");
});
