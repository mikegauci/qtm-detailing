"use client";

import { useRef, useState, useTransition } from "react";
import { format, parseISO } from "date-fns";
import {
  Check,
  CheckCheck,
  ExternalLink,
  Eye,
  FileText,
  HandCoins,
  Inbox,
  Pencil,
  Plus,
  Trash2,
  Undo2,
  X,
} from "lucide-react";
import { toast } from "sonner";
import {
  acceptInboxInvoice,
  createExpense,
  createInvoiceUploadUrl,
  createPayout,
  deleteExpense,
  deletePayout,
  dismissInboxInvoice,
  readInvoiceLines,
  setExpensePaid,
  setExpenseSettled,
  updateExpense,
} from "@/app/actions/admin/finances";
import {
  AdminDataTable,
  AdminTableCell,
  AdminTableHead,
  AdminTableHeaderCell,
  AdminTableRow,
} from "@/components/admin/admin-data-table";
import {
  EXPENSE_CATEGORIES,
  EXPENSE_CATEGORY_LABELS,
  PARTNER_NAMES,
  UTILITY_CATEGORIES,
  euro,
  isPaidByOwner,
  isSplitExpense,
  ownerOnlyAmount,
  parseExpenseItems,
  settlementAmount,
  splitAmount,
  type ExpenseCategory,
  type ExpenseItem,
} from "@/lib/admin/partner-split";
import type { Tables } from "@/lib/supabase/types";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { SubmitButton } from "@/components/ui/submit-button";
import { Textarea } from "@/components/ui/textarea";

type Expense = Tables<"finance_expenses">;
type Payout = Tables<"partner_payouts">;
type InboxItem = Tables<"expense_inbox">;
type Preview = { title: string; paths: string[] };

/** Shapes an emailed invoice like an expense so the normal expense form can be prefilled. */
function inboxDraft(item: InboxItem): Expense {
  const category = EXPENSE_CATEGORIES.includes(item.suggested_category as ExpenseCategory)
    ? (item.suggested_category as string)
    : "other";
  return {
    id: item.id,
    created_at: item.created_at,
    expense_date: item.invoice_date ?? item.received_at.slice(0, 10),
    amount: item.amount ?? (undefined as unknown as number),
    category,
    description: item.description || item.vendor || item.subject || "Emailed invoice",
    notes: item.invoice_number ? `Invoice ${item.invoice_number}` : null,
    invoice_path: null,
    invoice_paths: item.attachment_paths,
    // Pre-ticks "Already paid"; untick it for bills still to be paid.
    paid_on: item.invoice_date ?? item.received_at.slice(0, 10),
    shared: item.suggested_shared,
    items: item.items,
    settled_on: null,
  };
}

const MAX_INVOICE_BYTES = 10 * 1024 * 1024;
const MAX_ATTACHMENTS = 10;

function paidBy(category: string) {
  return UTILITY_CATEGORIES.includes(category as ExpenseCategory)
    ? PARTNER_NAMES.incubator
    : PARTNER_NAMES.owner;
}

function splitLabel(category: string) {
  return UTILITY_CATEGORIES.includes(category as ExpenseCategory) ? "50/50" : "Profit split";
}

function isPdf(path: string) {
  return path.toLowerCase().endsWith(".pdf");
}

function AttachmentTile({ path, url }: { path: string; url?: string }) {
  if (isPdf(path) || !url) {
    return (
      <span className="flex h-full w-full flex-col items-center justify-center text-red-300">
        <FileText className="h-4 w-4" />
        <span className="text-[9px] font-semibold">{isPdf(path) ? "PDF" : "FILE"}</span>
      </span>
    );
  }
  return <img src={url} alt="Attachment" loading="lazy" className="h-full w-full object-cover" />;
}

function InvoiceThumb({
  paths,
  invoiceUrls,
  onOpen,
}: {
  paths: string[];
  invoiceUrls: Record<string, string>;
  onOpen: () => void;
}) {
  const first = paths[0];
  if (!first || !invoiceUrls[first]) {
    return <div className="h-10 w-10 rounded-md border border-dashed border-white/10" />;
  }
  return (
    <button
      type="button"
      onClick={onOpen}
      title={paths.length > 1 ? `Quick view ${paths.length} attachments` : "Quick view attachment"}
      className="relative block h-10 w-10 overflow-hidden rounded-md border border-white/10 bg-white/5 transition hover:border-brand-purple-400"
    >
      <AttachmentTile path={first} url={invoiceUrls[first]} />
      {paths.length > 1 && (
        <span className="absolute right-0 bottom-0 rounded-tl bg-black/80 px-1 text-[10px] font-semibold text-white">
          {paths.length}
        </span>
      )}
    </button>
  );
}

function formatDate(date: string) {
  return format(parseISO(date), "d MMM yyyy");
}

async function uploadInvoice(file: File): Promise<string | null> {
  const prepared = await createInvoiceUploadUrl(file.name);
  if (!prepared.success || !prepared.signedUrl || !prepared.path) {
    toast.error(`${file.name}: ${prepared.message}`);
    return null;
  }
  const res = await fetch(prepared.signedUrl, {
    method: "PUT",
    headers: { "Content-Type": file.type || "application/octet-stream" },
    body: file,
  });
  if (!res.ok) {
    toast.error(`${file.name}: upload failed.`);
    return null;
  }
  return prepared.path;
}

/** Uploads every picked file; returns null (after a toast) if any check or upload fails. */
async function uploadInvoices(formData: FormData, keptCount: number): Promise<string[] | null> {
  const files = formData.getAll("invoice").filter((f): f is File => f instanceof File && f.size > 0);
  if (keptCount + files.length > MAX_ATTACHMENTS) {
    toast.error(`Up to ${MAX_ATTACHMENTS} attachments per expense.`);
    return null;
  }
  const tooBig = files.find((f) => f.size > MAX_INVOICE_BYTES);
  if (tooBig) {
    toast.error(`${tooBig.name} is over 10 MB.`);
    return null;
  }
  const paths = await Promise.all(files.map(uploadInvoice));
  return paths.every(Boolean) ? (paths as string[]) : null;
}

/** Invoice lines, each split with Mike or Max-only. Posts them as JSON in `items`. */
function LineItemsEditor({
  items,
  onChange,
  onCollapse,
}: {
  items: ExpenseItem[];
  onChange: (items: ExpenseItem[]) => void;
  onCollapse: () => void;
}) {
  const total = items.reduce((sum, i) => sum + (Number.isFinite(i.amount) ? i.amount : 0), 0);
  const maxOnly = items
    .filter((i) => !i.shared)
    .reduce((sum, i) => sum + (Number.isFinite(i.amount) ? i.amount : 0), 0);
  const update = (index: number, patch: Partial<ExpenseItem>) =>
    onChange(items.map((item, i) => (i === index ? { ...item, ...patch } : item)));

  return (
    <div className="space-y-2 rounded-xl border border-white/10 p-3">
      <input type="hidden" name="items" value={JSON.stringify(items)} />
      <div className="flex items-center justify-between gap-2">
        <Label>Lines</Label>
        <span className="text-xs text-white/50">
          Untick &ldquo;Split&rdquo; for {PARTNER_NAMES.owner}-only items
        </span>
      </div>
      {items.map((item, i) => (
        <div key={i} className="space-y-1.5 rounded-lg bg-white/5 p-2">
          <Input
            aria-label={`Line ${i + 1} description`}
            placeholder="Item"
            value={item.description}
            onChange={(e) => update(i, { description: e.target.value })}
            required
          />
          <div className="flex items-center gap-2">
            <Input
              aria-label={`Line ${i + 1} amount`}
              type="number"
              step="0.01"
              min="0"
              className="w-32"
              value={Number.isFinite(item.amount) ? item.amount : ""}
              onChange={(e) => update(i, { amount: e.target.value === "" ? NaN : Number(e.target.value) })}
              required
            />
            <label className="flex items-center gap-1.5 text-sm text-white/80">
              <input
                type="checkbox"
                checked={item.shared}
                onChange={(e) => update(i, { shared: e.target.checked })}
              />
              Split
            </label>
            <Button
              type="button"
              size="icon-sm"
              variant="ghost"
              className="ml-auto"
              title="Remove line"
              disabled={items.length === 1}
              onClick={() => onChange(items.filter((_, j) => j !== i))}
            >
              <Trash2 className="h-4 w-4 text-red-400" />
            </Button>
          </div>
        </div>
      ))}
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => onChange([...items, { description: "", amount: NaN, shared: true }])}
        >
          <Plus className="h-4 w-4" />
          Add line
        </Button>
        <button type="button" onClick={onCollapse} className="text-xs text-white/50 hover:text-white">
          Use a single amount instead
        </button>
      </div>
      <p className="text-xs text-white/60 tabular-nums">
        Total {euro.format(total)}
        {maxOnly > 0 && (
          <>
            {" "}· {PARTNER_NAMES.owner}-only {euro.format(maxOnly)} · split{" "}
            {euro.format(total - maxOnly)}
          </>
        )}
      </p>
    </div>
  );
}

function ExpenseFields({
  idPrefix,
  expense,
  today,
  invoiceUrls = {},
  onView,
}: {
  idPrefix: string;
  expense?: Expense;
  today: string;
  invoiceUrls?: Record<string, string>;
  /** Opens the attachment viewer popup at this index of the current attachments. */
  onView?: (paths: string[], index: number) => void;
}) {
  const existing = expense?.invoice_paths ?? [];
  const [items, setItems] = useState<ExpenseItem[]>(() => parseExpenseItems(expense?.items));
  const [singleAmount, setSingleAmount] = useState<number | undefined>(expense?.amount);
  const [readingLines, setReadingLines] = useState(false);
  const amountRef = useRef<HTMLInputElement>(null);
  const sharedRef = useRef<HTMLInputElement>(null);
  const itemized = items.length > 0;
  const itemsTotal = items.reduce((sum, i) => sum + (Number.isFinite(i.amount) ? i.amount : 0), 0);

  function breakIntoLines() {
    const amount = amountRef.current?.value ? Number(amountRef.current.value) : NaN;
    const manual = () =>
      setItems([
        { description: "", amount, shared: sharedRef.current?.checked ?? true },
        { description: "", amount: NaN, shared: true },
      ]);
    if (!existing.length) return manual();

    setReadingLines(true);
    readInvoiceLines(existing, Number.isFinite(amount) ? amount : null)
      .then((result) => {
        if (result.success && result.items?.length) {
          setItems(result.items);
          if (
            Number.isFinite(amount) &&
            result.total != null &&
            Math.abs(result.total - amount) >= 0.01
          ) {
            toast.warning(
              `The invoice total is ${euro.format(result.total)}, but the amount entered was ${euro.format(amount)}. Lines were adjusted to the amount entered, so check them.`,
            );
          } else toast.success(`${result.message} Check them before saving.`);
        } else {
          toast.error(result.message);
          manual();
        }
      })
      .catch(() => {
        toast.error("Couldn't read the invoice. Add the lines by hand.");
        manual();
      })
      .finally(() => setReadingLines(false));
  }

  function useSingleAmount() {
    setSingleAmount(Math.round(itemsTotal * 100) / 100);
    setItems([]);
  }

  return (
    <>
      <div className="grid grid-cols-2 gap-4">
        <div className="min-w-0 space-y-2">
          <Label htmlFor={`${idPrefix}_date`}>Date</Label>
          <Input
            id={`${idPrefix}_date`}
            name="expense_date"
            type="date"
            defaultValue={expense?.expense_date ?? today}
            required
          />
        </div>
        <div className="min-w-0 space-y-2">
          <Label htmlFor={`${idPrefix}_amount`}>Amount (€)</Label>
          {itemized ? (
            <Input
              key="total"
              id={`${idPrefix}_amount`}
              value={itemsTotal.toFixed(2)}
              readOnly
              title="Total of the lines below"
              className="text-white/60"
            />
          ) : (
            <Input
              key="amount"
              ref={amountRef}
              id={`${idPrefix}_amount`}
              name="amount"
              type="number"
              step="0.01"
              min="0"
              defaultValue={singleAmount}
              required
            />
          )}
        </div>
      </div>
      <div className="space-y-2">
        <Label>Category</Label>
        <Select name="category" defaultValue={expense?.category ?? "products"}>
          <SelectTrigger className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {EXPENSE_CATEGORIES.map((c) => (
              <SelectItem key={c} value={c}>
                {EXPENSE_CATEGORY_LABELS[c]} (paid by {paidBy(c)}, {splitLabel(c)})
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="space-y-2">
        <Label htmlFor={`${idPrefix}_description`}>Description</Label>
        <Input
          id={`${idPrefix}_description`}
          name="description"
          placeholder="e.g. Koch Chemie shampoo, water & electric bill Oct"
          defaultValue={expense?.description}
          required
        />
      </div>
      <div className="space-y-2">
        <Label htmlFor={`${idPrefix}_invoice`}>
          {existing.length ? "Add attachments" : "Attachments"} (PDFs or photos, up to {MAX_ATTACHMENTS})
        </Label>
        <Input
          id={`${idPrefix}_invoice`}
          name="invoice"
          type="file"
          accept="application/pdf,image/*"
          multiple
        />
        {existing.length > 0 && (
          <div className="space-y-1.5">
            <p className="text-xs text-white/60">Current attachments</p>
            <div className="flex flex-wrap gap-2">
              {existing.map((path, i) => {
                const url = invoiceUrls[path];
                return (
                  <div
                    key={path}
                    className="group flex items-center gap-1 rounded-md border border-white/10 p-1 text-xs text-white/70 has-checked:border-red-400/60"
                  >
                    <span className="block h-8 w-8 overflow-hidden rounded bg-white/5 group-has-checked:opacity-40">
                      <AttachmentTile path={path} url={url} />
                    </span>
                    <span className="px-1 group-has-checked:line-through group-has-checked:opacity-60">
                      #{i + 1}
                    </span>
                    {url && onView && (
                      <button
                        type="button"
                        onClick={() => onView(existing, i)}
                        title={`View attachment ${i + 1}`}
                        className="rounded p-1.5 text-white/60 transition hover:bg-white/10 hover:text-white"
                      >
                        <Eye className="h-4 w-4" />
                        <span className="sr-only">View attachment {i + 1}</span>
                      </button>
                    )}
                    <label
                      title={`Remove attachment ${i + 1} when saving`}
                      className="cursor-pointer rounded p-1.5 text-white/60 transition hover:bg-white/10 hover:text-red-400 has-checked:bg-red-500/20 has-checked:text-red-400"
                    >
                      <input type="checkbox" name="remove_invoice" value={path} className="sr-only" />
                      <Trash2 className="h-4 w-4" />
                      <span className="sr-only">Remove attachment {i + 1}</span>
                    </label>
                  </div>
                );
              })}
            </div>
            <p className="text-xs text-white/40">Attachments marked for removal are deleted when you save.</p>
          </div>
        )}
      </div>
      {itemized ? (
        <LineItemsEditor items={items} onChange={setItems} onCollapse={useSingleAmount} />
      ) : (
        <div className="space-y-2">
          <label className="flex items-start gap-2 text-sm text-white/80">
            <input
              ref={sharedRef}
              type="checkbox"
              name="shared"
              className="mt-0.5"
              defaultChecked={expense ? expense.shared !== false : true}
            />
            <span>
              Split with {PARTNER_NAMES.incubator}
              <span className="block text-xs text-white/50">
                Untick for things only {PARTNER_NAMES.owner} pays for, like equipment. It stays in
                the books but is not taken off the profit split.
              </span>
            </span>
          </label>
          <button
            type="button"
            onClick={breakIntoLines}
            disabled={readingLines}
            className="text-xs text-brand-purple-400 hover:underline disabled:opacity-60"
          >
            {readingLines
              ? "Reading the invoice lines…"
              : existing.length
                ? "Mixed invoice? Read its lines from the attachment"
                : "Mixed invoice? Break it into lines"}
          </button>
        </div>
      )}
      <label className="flex items-center gap-2 text-sm text-white/80">
        <input
          type="checkbox"
          name="paid"
          defaultChecked={expense ? Boolean(expense.paid_on) : true}
        />
        Already paid (unpaid bills are not counted in the split)
      </label>
      <div className="space-y-2">
        <Label htmlFor={`${idPrefix}_notes`}>Notes</Label>
        <Textarea id={`${idPrefix}_notes`} name="notes" defaultValue={expense?.notes ?? ""} />
      </div>
    </>
  );
}

/** Mike's share of an invoice Max paid, or Max's half of a bill Mike paid. */
function shareOf(e: Expense) {
  return settlementAmount(e.category, e.expense_date, splitAmount(e));
}

/** Open/settled label. Changes no money: the balance already counts every paid expense. */
function SettleToggle({
  expense,
  disabled,
  onToggle,
}: {
  expense: Expense;
  disabled: boolean;
  onToggle: (settled: boolean) => void;
}) {
  const who = isPaidByOwner(expense.category)
    ? `${PARTNER_NAMES.incubator}'s share`
    : `${PARTNER_NAMES.owner}'s half`;
  const amount = euro.format(shareOf(expense));

  if (expense.settled_on) {
    return (
      <button
        type="button"
        onClick={() => onToggle(false)}
        disabled={disabled}
        title={`${who} ${amount}. Click to mark as open again`}
        className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 text-xs text-emerald-300 transition hover:border-emerald-400/60 disabled:opacity-60"
      >
        <CheckCheck className="h-3.5 w-3.5" />
        Settled {formatDate(expense.settled_on)}
      </button>
    );
  }
  return (
    <button
      type="button"
      onClick={() => onToggle(true)}
      disabled={disabled}
      title="Click once you've settled up for this one"
      className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border border-amber-500/30 bg-amber-500/10 px-2.5 py-1 text-xs text-amber-200 transition hover:border-amber-400/60 disabled:opacity-60"
    >
      <HandCoins className="h-3.5 w-3.5" />
      {who} {amount} · open
    </button>
  );
}

function readExpenseForm(formData: FormData) {
  const items = parseExpenseItems(JSON.parse(String(formData.get("items") ?? "[]")));
  return {
    expense_date: String(formData.get("expense_date") ?? ""),
    category: String(formData.get("category") ?? ""),
    description: String(formData.get("description") ?? ""),
    // With lines, the server sets the amount to their total.
    amount: items.length ? items.reduce((sum, i) => sum + i.amount, 0) : Number(formData.get("amount")),
    notes: (formData.get("notes") as string) || null,
    paid: formData.get("paid") === "on",
    // Lines carry their own split flags.
    shared: items.length ? true : formData.get("shared") === "on",
    items,
  };
}

export function FinancesManager({
  expenses,
  payouts,
  inbox,
  invoiceUrls,
  today,
}: {
  expenses: Expense[];
  payouts: Payout[];
  inbox: InboxItem[];
  invoiceUrls: Record<string, string>;
  today: string;
}) {
  const [isPending, startTransition] = useTransition();
  const [showCreate, setShowCreate] = useState(false);
  const [editing, setEditing] = useState<Expense | null>(null);
  const [showPayout, setShowPayout] = useState(false);
  const [reviewing, setReviewing] = useState<InboxItem | null>(null);
  const [previewing, setPreviewing] = useState<Preview | null>(null);
  const [previewIndex, setPreviewIndex] = useState(0);
  const previewPaths = previewing?.paths ?? [];
  const previewPath = previewPaths[previewIndex];
  const previewUrl = previewPath ? invoiceUrls[previewPath] : undefined;

  function handleCreate(formData: FormData) {
    startTransition(async () => {
      const invoicePaths = await uploadInvoices(formData, 0);
      if (!invoicePaths) return;
      const result = await createExpense({ ...readExpenseForm(formData), invoice_paths: invoicePaths });
      if (result.success) {
        toast.success(result.message);
        setShowCreate(false);
      } else toast.error(result.message);
    });
  }

  function handleUpdate(formData: FormData) {
    if (!editing) return;
    const id = editing.id;
    const removing = formData.getAll("remove_invoice").map(String);
    const keptCount = editing.invoice_paths.filter((p) => !removing.includes(p)).length;
    startTransition(async () => {
      const invoicePaths = await uploadInvoices(formData, keptCount);
      if (!invoicePaths) return;
      const result = await updateExpense(id, {
        ...readExpenseForm(formData),
        invoice_paths: invoicePaths,
        remove_invoice_paths: removing,
      });
      if (result.success) {
        toast.success(result.message);
        setEditing(null);
      } else toast.error(result.message);
    });
  }

  function openViewer(title: string) {
    return (paths: string[], index: number) => {
      setPreviewIndex(index);
      setPreviewing({ title, paths });
    };
  }

  function handleAcceptInbox(formData: FormData) {
    if (!reviewing) return;
    const id = reviewing.id;
    const removing = formData.getAll("remove_invoice").map(String);
    const keptCount = reviewing.attachment_paths.filter((p) => !removing.includes(p)).length;
    startTransition(async () => {
      const invoicePaths = await uploadInvoices(formData, keptCount);
      if (!invoicePaths) return;
      const result = await acceptInboxInvoice(id, {
        ...readExpenseForm(formData),
        invoice_paths: invoicePaths,
        remove_invoice_paths: removing,
      });
      if (result.success) {
        toast.success(result.message);
        setReviewing(null);
      } else toast.error(result.message);
    });
  }

  function handleDismissInbox(item: InboxItem) {
    if (!confirm(`Dismiss "${item.subject || "this email"}"? Its attachments will be deleted.`)) return;
    startTransition(async () => {
      const result = await dismissInboxInvoice(item.id);
      if (result.success) toast.success(result.message);
      else toast.error(result.message);
    });
  }

  function handleSetPaid(id: string, paid: boolean) {
    startTransition(async () => {
      const result = await setExpensePaid(id, paid, today);
      if (result.success) toast.success(result.message);
      else toast.error(result.message);
    });
  }

  function handleSetSettled(id: string, settled: boolean) {
    if (!settled && !confirm("Mark this expense as open again?")) return;
    startTransition(async () => {
      const result = await setExpenseSettled(id, settled, today);
      if (result.success) toast.success(result.message);
      else toast.error(result.message);
    });
  }

  function handleDeleteExpense(id: string) {
    if (!confirm("Delete this expense and its attachments?")) return;
    startTransition(async () => {
      const result = await deleteExpense(id);
      if (result.success) toast.success(result.message);
      else toast.error(result.message);
    });
  }

  function handleCreatePayout(formData: FormData) {
    startTransition(async () => {
      const result = await createPayout({
        paid_on: String(formData.get("paid_on") ?? ""),
        amount: Number(formData.get("amount")),
        method: (formData.get("method") as string) || null,
        notes: (formData.get("notes") as string) || null,
        settle_through:
          formData.get("settle") === "on" ? String(formData.get("settle_through") ?? "") : null,
      });
      if (result.success) {
        toast.success(result.message);
        setShowPayout(false);
      } else toast.error(result.message);
    });
  }

  function handleDeletePayout(id: string) {
    if (!confirm("Delete this payment record?")) return;
    startTransition(async () => {
      const result = await deletePayout(id);
      if (result.success) toast.success(result.message);
      else toast.error(result.message);
    });
  }

  const openExpenses = expenses.filter((e) => e.paid_on && !e.settled_on && isSplitExpense(e));
  const openShare = (byOwner: boolean) =>
    openExpenses
      .filter((e) => isPaidByOwner(e.category) === byOwner)
      .reduce((sum, e) => sum + shareOf(e), 0);
  const openOwnerOwes = openShare(false);
  const openIncubatorShare = openShare(true);

  return (
    <div className="space-y-10">
      <section className="space-y-4">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-lg font-semibold text-white">Expenses and bills</h2>
          <Dialog open={showCreate} onOpenChange={setShowCreate}>
            <DialogTrigger asChild>
              <Button>
                <Plus className="h-4 w-4" />
                Add expense
              </Button>
            </DialogTrigger>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>Add expense</DialogTitle>
              </DialogHeader>
              <form action={handleCreate} className="space-y-4">
                <ExpenseFields idPrefix="create" today={today} />
                <SubmitButton isPending={isPending} label="Add expense" pendingLabel="Saving..." />
              </form>
            </DialogContent>
          </Dialog>
        </div>

        {inbox.length > 0 && (
          <div className="space-y-3 rounded-2xl border border-brand-purple-400/40 bg-brand-purple-400/5 p-4">
            <div className="flex items-center gap-2">
              <Inbox className="h-4 w-4 text-brand-purple-400" />
              <h3 className="text-sm font-semibold text-white">
                Emailed invoices to review ({inbox.length})
              </h3>
            </div>
            <p className="text-xs text-white/60">
              Check the details, then add each one as an
              expense or dismiss it. They are not counted in the split until added.
            </p>
            <ul className="space-y-2">
              {inbox.map((item) => {
                const draft = inboxDraft(item);
                return (
                  <li
                    key={item.id}
                    className="flex flex-wrap items-center gap-3 rounded-xl border border-white/10 bg-black/20 p-3"
                  >
                    <InvoiceThumb
                      paths={item.attachment_paths}
                      invoiceUrls={invoiceUrls}
                      onOpen={() => {
                        setPreviewIndex(0);
                        setPreviewing({ title: draft.description, paths: item.attachment_paths });
                      }}
                    />
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-medium text-white">{draft.description}</p>
                      <p className="truncate text-xs text-white/50">
                        {item.vendor ? `${item.vendor} · ` : ""}
                        {item.invoice_date ? formatDate(item.invoice_date) : "No date found"} · from{" "}
                        {item.from_email}
                      </p>
                      {item.ai_notes && <p className="text-xs text-amber-300">{item.ai_notes}</p>}
                    </div>
                    <span className="tabular-nums font-semibold text-white">
                      {item.amount != null ? euro.format(Number(item.amount)) : "—"}
                    </span>
                    <div className="flex gap-1">
                      <Button size="sm" onClick={() => setReviewing(item)} disabled={isPending}>
                        <Check className="h-4 w-4" />
                        Review and add
                      </Button>
                      <Button
                        size="icon-sm"
                        variant="ghost"
                        onClick={() => handleDismissInbox(item)}
                        disabled={isPending}
                        title="Dismiss"
                      >
                        <X className="h-4 w-4 text-red-400" />
                      </Button>
                    </div>
                  </li>
                );
              })}
            </ul>
          </div>
        )}

        <Dialog open={Boolean(reviewing)} onOpenChange={(open) => !open && setReviewing(null)}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Add emailed invoice</DialogTitle>
            </DialogHeader>
            {reviewing && (
              <form action={handleAcceptInbox} className="space-y-4">
                <p className="text-xs text-white/60">
                  From {reviewing.from_email}: &ldquo;{reviewing.subject}&rdquo;. Filled in by AI, so
                  check the amount and date against the attachment.
                </p>
                {reviewing.ai_notes && (
                  <p className="text-xs text-amber-300">{reviewing.ai_notes}</p>
                )}
                <ExpenseFields
                  idPrefix="inbox"
                  expense={inboxDraft(reviewing)}
                  today={today}
                  invoiceUrls={invoiceUrls}
                  onView={openViewer(inboxDraft(reviewing).description)}
                />
                <SubmitButton isPending={isPending} label="Add expense" pendingLabel="Saving..." />
              </form>
            )}
          </DialogContent>
        </Dialog>

        {openExpenses.length > 0 && (
          <p className="text-sm text-white/70">
            Not settled yet:{" "}
            <span className="text-amber-200">
              {PARTNER_NAMES.owner}&apos;s half of bills {euro.format(openOwnerOwes)}
            </span>
            {" · "}
            <span className="text-amber-200">
              {PARTNER_NAMES.incubator}&apos;s share of invoices {euro.format(openIncubatorShare)}
            </span>
            <span className="block text-xs text-white/40">
              Labels only. The balance above already counts every paid expense; settle up with
              Record payment.
            </span>
          </p>
        )}

        <AdminDataTable maxRows={6} isEmpty={expenses.length === 0} emptyMessage="No expenses recorded yet.">
          <AdminTableHead>
            <AdminTableHeaderCell className="w-14">
              <span className="sr-only">Invoice preview</span>
            </AdminTableHeaderCell>
            <AdminTableHeaderCell>Date</AdminTableHeaderCell>
            <AdminTableHeaderCell>Description</AdminTableHeaderCell>
            <AdminTableHeaderCell>Category</AdminTableHeaderCell>
            <AdminTableHeaderCell>Paid by</AdminTableHeaderCell>
            <AdminTableHeaderCell>Amount</AdminTableHeaderCell>
            <AdminTableHeaderCell>Status</AdminTableHeaderCell>
            <AdminTableHeaderCell>Actions</AdminTableHeaderCell>
          </AdminTableHead>
          <tbody>
            {expenses.map((e) => (
              <AdminTableRow key={e.id}>
                <AdminTableCell>
                  <InvoiceThumb
                    paths={e.invoice_paths}
                    invoiceUrls={invoiceUrls}
                    onOpen={() => {
                      setPreviewIndex(0);
                      setPreviewing({ title: e.description, paths: e.invoice_paths });
                    }}
                  />
                </AdminTableCell>
                <AdminTableCell className="whitespace-nowrap text-white/70">
                  {formatDate(e.expense_date)}
                </AdminTableCell>
                <AdminTableCell className="font-medium text-white">
                  {e.description}
                  {e.notes && <p className="text-xs font-normal text-white/50">{e.notes}</p>}
                </AdminTableCell>
                <AdminTableCell>
                  <Badge
                    variant={UTILITY_CATEGORIES.includes(e.category as ExpenseCategory) ? "warning" : "default"}
                  >
                    {EXPENSE_CATEGORY_LABELS[e.category as ExpenseCategory] ?? e.category}
                  </Badge>
                  {!isSplitExpense(e) ? (
                    <Badge variant="outline" className="mt-1 block w-fit">
                      Not split
                    </Badge>
                  ) : ownerOnlyAmount(e) > 0 ? (
                    <Badge variant="outline" className="mt-1 block w-fit">
                      {euro.format(ownerOnlyAmount(e))} {PARTNER_NAMES.owner}-only
                    </Badge>
                  ) : null}
                </AdminTableCell>
                <AdminTableCell className="text-white/70">{paidBy(e.category)}</AdminTableCell>
                <AdminTableCell className="tabular-nums text-white">
                  {euro.format(Number(e.amount))}
                </AdminTableCell>
                <AdminTableCell>
                  {e.paid_on ? (
                    <div className="flex flex-col items-start gap-1.5">
                      <div className="flex items-center gap-1">
                        <Badge variant="success">Paid {formatDate(e.paid_on)}</Badge>
                        <Button
                          size="icon-sm"
                          variant="ghost"
                          onClick={() => handleSetPaid(e.id, false)}
                          disabled={isPending}
                          title="Mark as unpaid"
                        >
                          <Undo2 className="h-4 w-4 text-white/50" />
                        </Button>
                      </div>
                      {isSplitExpense(e) && (
                        <SettleToggle
                          expense={e}
                          disabled={isPending}
                          onToggle={(settled) => handleSetSettled(e.id, settled)}
                        />
                      )}
                    </div>
                  ) : (
                    <Button
                      size="sm"
                      onClick={() => handleSetPaid(e.id, true)}
                      disabled={isPending}
                    >
                      <Check className="h-4 w-4" />
                      Mark paid
                    </Button>
                  )}
                </AdminTableCell>
                <AdminTableCell>
                  <div className="flex gap-1">
                    <Dialog
                      open={editing?.id === e.id}
                      onOpenChange={(open) => setEditing(open ? e : null)}
                    >
                      <DialogTrigger asChild>
                        <Button size="icon-sm" variant="ghost" title="Edit">
                          <Pencil className="h-4 w-4" />
                        </Button>
                      </DialogTrigger>
                      <DialogContent>
                        <DialogHeader>
                          <DialogTitle>Edit expense</DialogTitle>
                        </DialogHeader>
                        <form action={handleUpdate} className="space-y-4">
                          <ExpenseFields
                            idPrefix="edit"
                            expense={e}
                            today={today}
                            invoiceUrls={invoiceUrls}
                            onView={openViewer(e.description)}
                          />
                          <SubmitButton isPending={isPending} label="Save changes" pendingLabel="Saving..." />
                        </form>
                      </DialogContent>
                    </Dialog>
                    <Button
                      size="icon-sm"
                      variant="ghost"
                      onClick={() => handleDeleteExpense(e.id)}
                      disabled={isPending}
                      title="Delete"
                    >
                      <Trash2 className="h-4 w-4 text-red-400" />
                    </Button>
                  </div>
                </AdminTableCell>
              </AdminTableRow>
            ))}
          </tbody>
        </AdminDataTable>

        <Dialog open={Boolean(previewing)} onOpenChange={(open) => !open && setPreviewing(null)}>
          <DialogContent className="sm:max-w-3xl">
            <DialogHeader>
              <DialogTitle>{previewing?.title}</DialogTitle>
            </DialogHeader>
            {previewPath && previewUrl ? (
              <div className="space-y-3">
                {previewPaths.length > 1 && (
                  <div className="flex flex-wrap gap-2">
                    {previewPaths.map((path, i) => (
                      <button
                        key={path}
                        type="button"
                        onClick={() => setPreviewIndex(i)}
                        title={`Attachment ${i + 1}`}
                        className={`block h-12 w-12 overflow-hidden rounded-md border bg-white/5 transition ${
                          i === previewIndex
                            ? "border-brand-purple-400"
                            : "border-white/10 hover:border-white/30"
                        }`}
                      >
                        <AttachmentTile path={path} url={invoiceUrls[path]} />
                      </button>
                    ))}
                  </div>
                )}
                {isPdf(previewPath) ? (
                  <iframe
                    src={previewUrl}
                    title="Invoice PDF"
                    className="h-[70vh] w-full rounded-md border border-white/10 bg-white"
                  />
                ) : (
                  <img
                    src={previewUrl}
                    alt="Invoice"
                    className="max-h-[70vh] w-full rounded-md object-contain"
                  />
                )}
                <a
                  href={previewUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 text-sm text-brand-purple-400 hover:underline"
                >
                  <ExternalLink className="h-4 w-4" />
                  Open in new tab
                </a>
              </div>
            ) : (
              <p className="text-sm text-white/60">Attachment link expired. Refresh the page.</p>
            )}
          </DialogContent>
        </Dialog>
      </section>

      <section className="space-y-4">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-lg font-semibold text-white">Job Payments</h2>
          <Dialog open={showPayout} onOpenChange={setShowPayout}>
            <DialogTrigger asChild>
              <Button>
                <Plus className="h-4 w-4" />
                Record payment
              </Button>
            </DialogTrigger>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>Record payment to {PARTNER_NAMES.incubator}</DialogTitle>
              </DialogHeader>
              <form action={handleCreatePayout} className="space-y-4">
                <div className="grid grid-cols-2 gap-4">
                  <div className="min-w-0 space-y-2">
                    <Label htmlFor="payout_date">Date</Label>
                    <Input id="payout_date" name="paid_on" type="date" defaultValue={today} required />
                  </div>
                  <div className="min-w-0 space-y-2">
                    <Label htmlFor="payout_amount">Amount (€)</Label>
                    <Input id="payout_amount" name="amount" type="number" step="0.01" min="0.01" required />
                  </div>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="payout_method">Method</Label>
                  <Input id="payout_method" name="method" placeholder="Revolut, bank transfer, cash" />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="payout_notes">Notes</Label>
                  <Textarea id="payout_notes" name="notes" />
                </div>
                <div className="space-y-2 rounded-xl border border-white/10 p-3">
                  <label className="flex items-start gap-2 text-sm text-white/80">
                    <input type="checkbox" name="settle" defaultChecked className="mt-0.5" />
                    <span>
                      Mark expenses as settled up to
                      <span className="block text-xs text-white/50">
                        Every paid expense on or before this date gets a green Settled label.
                      </span>
                    </span>
                  </label>
                  <Input
                    aria-label="Settle expenses up to"
                    name="settle_through"
                    type="date"
                    defaultValue={today}
                  />
                </div>
                <SubmitButton isPending={isPending} label="Record payment" pendingLabel="Saving..." />
              </form>
            </DialogContent>
          </Dialog>
        </div>

        <AdminDataTable maxRows={6} isEmpty={payouts.length === 0} emptyMessage="No payments recorded yet.">
          <AdminTableHead>
            <AdminTableHeaderCell>Date</AdminTableHeaderCell>
            <AdminTableHeaderCell>Amount</AdminTableHeaderCell>
            <AdminTableHeaderCell>Method</AdminTableHeaderCell>
            <AdminTableHeaderCell>Notes</AdminTableHeaderCell>
            <AdminTableHeaderCell>Actions</AdminTableHeaderCell>
          </AdminTableHead>
          <tbody>
            {payouts.map((p) => (
              <AdminTableRow key={p.id}>
                <AdminTableCell className="whitespace-nowrap text-white/70">
                  {formatDate(p.paid_on)}
                </AdminTableCell>
                <AdminTableCell className="tabular-nums font-medium text-white">
                  {euro.format(Number(p.amount))}
                </AdminTableCell>
                <AdminTableCell className="text-white/70">
                  {p.direction === "to_owner" ? (
                    <Badge variant="destructive">
                      {PARTNER_NAMES.incubator} → {PARTNER_NAMES.owner}
                    </Badge>
                  ) : p.expense_id ? (
                    <Badge variant="warning">Utility half</Badge>
                  ) : (
                    (p.method ?? "—")
                  )}
                </AdminTableCell>
                <AdminTableCell className="text-white/70">{p.notes ?? "—"}</AdminTableCell>
                <AdminTableCell>
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    onClick={() => handleDeletePayout(p.id)}
                    disabled={isPending}
                    title="Delete"
                  >
                    <Trash2 className="h-4 w-4 text-red-400" />
                  </Button>
                </AdminTableCell>
              </AdminTableRow>
            ))}
          </tbody>
        </AdminDataTable>
      </section>
    </div>
  );
}
