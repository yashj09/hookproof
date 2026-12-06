import { Amount, Cost, type Token } from "@/components/receipt";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

export type SenderRow = { sender: string; output: bigint | null; costBps: number | null; missing?: string };

export function SenderTable({ label, rows, token }: { label: string; rows: SenderRow[]; token: Token }) {
  return (
    <Table aria-label={label}>
      <TableHeader>
        <TableRow className="hover:bg-transparent">
          <TableHead scope="col" className="pl-4 sm:pl-5">Sender</TableHead>
          <TableHead scope="col" className="text-right">Received</TableHead>
          <TableHead scope="col" className="pr-4 text-right sm:pr-5">Hook cost</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map(({ sender, output, costBps, missing = "Refused" }) => (
          <TableRow key={sender}>
            <TableCell className="pl-4 whitespace-normal sm:pl-5">{sender}</TableCell>
            <TableCell className="text-right whitespace-normal">
              {output === null ? <span className="text-muted-foreground">{missing}</span> : <Amount raw={output} token={token} />}
            </TableCell>
            <TableCell className="pr-4 text-right sm:pr-5">
              {costBps === null ? <span className="text-muted-foreground">n/a</span> : <Cost bps={costBps} />}
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
