import { useQueryClient } from "@tanstack/react-query";
import {
  getGetDashboardSummaryQueryKey, getGetDenMapQueryKey, getListBirthstonesQueryKey, getListContainersQueryKey,
  getListMaterialOrdersQueryKey, getListPhysicalContainersQueryKey,
  getListBundlesQueryKey, getListSlabsQueryKey, getListMovementMemosQueryKey, getListQuotesQueryKey,
  getListDeletionRequestsQueryKey, getListSystemUsersQueryKey, getListLifecycleStagesQueryKey,
} from "@workspace/api-client-react";

export function useInvalidateAll() {
  const qc = useQueryClient();
  return () => {
    [getGetDashboardSummaryQueryKey(), getGetDenMapQueryKey(), getListBirthstonesQueryKey(), getListContainersQueryKey(),
     getListMaterialOrdersQueryKey(), getListPhysicalContainersQueryKey(),
     getListBundlesQueryKey(), getListSlabsQueryKey(), getListMovementMemosQueryKey(), getListQuotesQueryKey(),
     getListDeletionRequestsQueryKey(), getListSystemUsersQueryKey(), getListLifecycleStagesQueryKey(),
     ["/api/slabs"], ["/api/quotes"]].forEach((k) => qc.invalidateQueries({ queryKey: [k[0]] }));
    qc.invalidateQueries();
  };
}
