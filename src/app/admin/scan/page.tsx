import { AdminPageHeader } from "@/components/admin/page-header";
import { Scanner } from "@/components/admin/scanner";
import { requirePermission } from "@/lib/auth";
import { can } from "@/lib/permissions";

export const metadata = { title: "Scan" };

/** Scan order barcodes/QR codes (camera, USB scanner or typed) to mark orders packed, shipped, arrived, delivered… */
export default async function ScanPage() {
  const { profile } = await requirePermission("orders.view");
  return (
    <>
      <AdminPageHeader title="Scan" description="Scan the barcode or QR code on a packing slip, shipping label or invoice. Use the camera, a USB barcode scanner, or type the order number." />
      <Scanner canUpdate={can(profile, "orders.update")} />
    </>
  );
}
