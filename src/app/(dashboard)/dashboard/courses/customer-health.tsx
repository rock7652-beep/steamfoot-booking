"use client";
import { StaffCustomerHealthTracking } from "@/components/staff-customer-health-tracking";
export function CourseCustomerHealth({ scope = "course", customerId, canEdit }: { scope?: "beauty" | "course"; customerId: string; canEdit: boolean }) {
  return <StaffCustomerHealthTracking key={customerId} module={scope} customerId={customerId} manage={canEdit} />;
}
