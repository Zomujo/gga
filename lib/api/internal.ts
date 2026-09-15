import {
  ApiError,
  ensureLocationCache,
  fromBackendStatus,
  getChildTownIds,
  getLocationById,
  isValidGhanaPhoneInput,
  mapCase,
  mapDepartment,
  mapLocation,
  mapUser,
  request,
  resolveLocationId,
  toGhanaPhoneE164,
  toBackendCategory,
  toBackendRole,
  toBackendStatus,
  toDisplayLabel,
  toDisplayStatus,
  type ApiComplaint,
  type ApiDepartment,
  type ApiLocation,
  type ApiUser,
  type FrontendRole,
  type FrontendStatus,
  type RawApiSuccess,
  type RawCase,
  type RawDepartment,
  type RawLocation,
  type RawPaginated,
  type RawUser,
  unwrapArray,
  unwrapData,
  unwrapPaginated,
} from "./core";

interface AuthResponse {
  user: ApiUser;
  accessToken: string;
}

export async function loginUser(input: { email: string; password: string }): Promise<AuthResponse> {
  try {
    await ensureLocationCache();
  } catch {}
  const payload = await request<RawApiSuccess<{ accessToken: string; user: RawUser }>>("/auth/login", {
    method: "POST",
    body: input,
  });
  const data = unwrapData<{ accessToken: string; user: RawUser }>(payload);
  return { accessToken: data.accessToken, user: mapUser(data.user) };
}

export async function registerUser(input: {
  email: string;
  password: string;
  fullName: string;
  phoneNumber?: string;
  departmentId?: string;
  role?: FrontendRole;
  district?: string;
}): Promise<AuthResponse> {
  const locationId = await resolveLocationId(input.district);
  await request("/auth/register", {
    method: "POST",
    body: {
      email: input.email,
      password: input.password,
      fullName: input.fullName,
      phoneNumber: toGhanaPhoneE164(input.phoneNumber),
      departmentId: input.departmentId,
      role: toBackendRole(input.role ?? "navigator"),
      locationId,
    },
  });
  return loginUser({ email: input.email, password: input.password });
}

export async function getProfile(token: string): Promise<ApiUser> {
  await ensureLocationCache(token);
  const payload = await request<RawApiSuccess<RawUser>>("/auth/profile", { token });
  return mapUser(unwrapData<RawUser>(payload));
}

export async function getComplaints(
  token: string,
  options?: { district?: string; page?: number; pageSize?: number }
): Promise<{ rows: ApiComplaint[]; total: number; page: number; pageSize: number }> {
  await ensureLocationCache(token);
  const locationId = await resolveLocationId(options?.district, token);
  const selectedLocation = getLocationById(locationId);
  const isMetroDistrict = selectedLocation?.type === "METRO_DISTRICT";
  const childTownIds = isMetroDistrict ? getChildTownIds(locationId) : [];
  const resolvedPage = options?.page ?? 1;
  const resolvedPageSize = options?.pageSize ?? 10;
  const query = { locationId, page: resolvedPage, pageSize: resolvedPageSize };
  let page: { rows: RawCase[]; total: number; page: number; pageSize: number };
  try {
    const payload = await request<
      RawPaginated<RawCase> | RawApiSuccess<RawPaginated<RawCase>>
    >("/cases", {
      token,
      query: isMetroDistrict
        ? { page: 1, pageSize: 1000 }
        : query,
    });
    const resolvedPage = unwrapPaginated<RawCase>(payload);
    if (isMetroDistrict) {
      const filteredRows = resolvedPage.rows.filter((item) =>
        childTownIds.includes(item.locationId ?? "")
      );
      const pageStart = (query.page - 1) * query.pageSize;
      page = {
        ...resolvedPage,
        rows: filteredRows.slice(pageStart, pageStart + query.pageSize),
        total: filteredRows.length,
        page: query.page,
        pageSize: query.pageSize,
      };
    } else {
      page = resolvedPage;
    }
  } catch (error) {
    if (!(error instanceof ApiError) || error.status < 500 || !locationId) throw error;
    const fallbackPayload = await request<RawPaginated<RawCase> | RawApiSuccess<RawPaginated<RawCase>>>(
      "/cases",
      { token, query: { page: options?.page ?? 1, pageSize: options?.pageSize ?? 10 } }
    );
    const fallbackPage = unwrapPaginated<RawCase>(fallbackPayload);
    const filteredRows = fallbackPage.rows.filter((item) => item.locationId === locationId);
    page = { ...fallbackPage, rows: filteredRows, total: filteredRows.length };
  }
  return {
    rows: page.rows.map(mapCase),
    total: page.total,
    page: page.page,
    pageSize: page.pageSize,
  };
}

export async function getComplaint(token: string, id: string): Promise<ApiComplaint> {
  await ensureLocationCache(token);
  const payload = await request<RawApiSuccess<RawCase>>(`/cases/${id}`, { token });
  return mapCase(unwrapData<RawCase>(payload));
}

export async function getComplaintByCode(code: string): Promise<ApiComplaint> {
  await ensureLocationCache();
  const payload = await request<RawApiSuccess<RawCase>>(`/cases/code/${encodeURIComponent(code)}`);
  return mapCase(unwrapData<RawCase>(payload));
}

export async function getUser(token: string, id: string): Promise<ApiUser> {
  const users = await request<RawPaginated<RawUser>>("/users", {
    token,
    query: { page: 1, pageSize: 100, query: id },
  });
  const found = (users.rows ?? []).find((user) => user.id === id);
  if (!found) throw new ApiError("User not found", 404);
  await ensureLocationCache(token);
  return mapUser(found);
}

export async function createAdminUser(
  token: string,
  input: {
    fullName: string;
    email: string;
    password: string;
    locationId: string;
  }
): Promise<ApiUser> {
  const payload = await request<RawApiSuccess<RawUser>>("/users", {
    method: "POST",
    token,
    body: {
      ...input,
      role: "ADMIN",
    },
  });
  return mapUser(unwrapData<RawUser>(payload));
}

export async function submitComplaint(
  token: string,
  input: { phoneNumber: string; district: string; category: string; otherCategory?: string; description?: string }
): Promise<{ id: string; code: string }> {
  const locationId = await resolveLocationId(input.district, token);
  if (!locationId) throw new ApiError("No locations are configured yet. Please create at least one location.", 400);
  const payload = await request<RawApiSuccess<RawCase>>("/cases/citizen", {
    method: "POST",
    token: undefined,
    body: {
      phoneNumber: toGhanaPhoneE164(input.phoneNumber),
      locationId,
      category: toBackendCategory(input.category),
      otherCategory: input.otherCategory,
      description: input.description,
    },
  });
  const created = unwrapData<RawCase>(payload);
  return { id: created.id, code: created.code };
}

export async function submitComplaintByNavigator(
  token: string,
  input: {
    fullName?: string;
    age?: number;
    gender?: string;
    assistiveDevice?: string;
    otherAssistiveDevice?: string;
    phoneNumber: string;
    isAnonymous?: boolean;
    caregiverPhoneNumber?: string;
    language?: string;
    category: string;
    otherCategory?: string;
    issueTypes?: string[];
    otherIssueType?: string;
    requestType?: string;
    otherRequest?: string;
    district: string;
    description?: string;
  },
  options?: { code?: string }
): Promise<{ id: string; code: string }> {
  void options;
  const locationId = await resolveLocationId(input.district, token);
  if (!locationId) throw new ApiError("No locations are configured yet. Please create at least one location.", 400);
  const payload = await request<RawApiSuccess<RawCase>>("/cases/portal", {
    method: "POST",
    token,
    body: {
      fullName: input.fullName,
      phoneNumber: toGhanaPhoneE164(input.phoneNumber),
      locationId,
      category: toBackendCategory(input.category),
      isAnonymous: input.isAnonymous,
      otherCategory: input.otherCategory,
      description: input.description,
      channel: "PORTAL",
    },
  });
  const created = unwrapData<RawCase>(payload);
  return { id: created.id, code: created.code };
}

export async function uploadComplaintAttachment(
  token: string,
  caseId: string,
  file: File
): Promise<string> {
  const formData = new FormData();
  formData.append("file", file);
  const payload = await request<RawApiSuccess<string>>(
    `/cases/${caseId}/attachment`,
    {
      method: "PUT",
      token,
      body: formData,
      isFormData: true,
    }
  );
  return unwrapData<string>(payload);
}

export async function getNavigators(token: string): Promise<{ rows: ApiUser[] }> {
  await ensureLocationCache(token);
  const payload = await request<RawPaginated<RawUser>>("/users", {
    token,
    query: { role: "FIELD_OFFICER", page: 1, pageSize: 100 },
  });
  return { rows: (payload.rows ?? []).map(mapUser) };
}

export async function getDistrictOfficers(token: string, district?: string): Promise<{ rows: ApiUser[] }> {
  await ensureLocationCache(token);
  const locationId = await resolveLocationId(district, token);
  const payload = await request<RawPaginated<RawUser>>("/users", {
    token,
    query: { role: "STAFF_OFFICER", locationId, page: 1, pageSize: 100 },
  });
  return { rows: (payload.rows ?? []).map(mapUser) };
}

export async function getAdmins(token: string): Promise<{ rows: ApiUser[] }> {
  await ensureLocationCache(token);
  const payload = await request<RawPaginated<RawUser>>("/users", {
    token,
    query: { role: "ADMIN", page: 1, pageSize: 100 },
  });
  return { rows: (payload.rows ?? []).map(mapUser) };
}

export async function getDepartments(
  token: string
): Promise<{ rows: ApiDepartment[] }> {
  const payload = await request<
    RawPaginated<RawDepartment> | RawApiSuccess<RawPaginated<RawDepartment>>
  >("/departments", {
    token,
    query: { page: 1, pageSize: 100 },
  });
  const page = unwrapPaginated<RawDepartment>(payload);
  return { rows: page.rows.map(mapDepartment) };
}

export async function createDepartment(
  token: string,
  input: { name: string; scope?: "DISTRICT" | "MUNICIPAL" }
): Promise<ApiDepartment> {
  const payload = await request<RawApiSuccess<RawDepartment>>("/departments", {
    method: "POST",
    token,
    body: input,
  });
  return mapDepartment(unwrapData<RawDepartment>(payload));
}

export async function updateDepartment(
  token: string,
  departmentId: string,
  input: {
    name?: string;
    scope?: "DISTRICT" | "MUNICIPAL";
    isActive?: boolean;
  }
): Promise<ApiDepartment> {
  const payload = await request<RawApiSuccess<RawDepartment>>(
    `/departments/${departmentId}`,
    {
      method: "PATCH",
      token,
      body: input,
    }
  );
  return mapDepartment(unwrapData<RawDepartment>(payload));
}

export async function assignComplaint(
  token: string,
  complaintId: string,
  input: { assignedToId: string; expectedResolutionDate?: string }
): Promise<ApiComplaint> {
  const payload = await request<RawApiSuccess<RawCase>>(`/cases/${complaintId}/assign`, {
    method: "PATCH",
    token,
    body: input,
  });
  return mapCase(unwrapData<RawCase>(payload));
}

export async function escalateComplaint(
  token: string,
  complaintId: string,
  input: { assignedToId: string; escalationReason: string }
): Promise<ApiComplaint> {
  const payload = await request<RawApiSuccess<RawCase>>(`/cases/${complaintId}/escalate`, {
    method: "PATCH",
    token,
    body: input,
  });
  return mapCase(unwrapData<RawCase>(payload));
}

export async function updateComplaintStatus(
  token: string,
  complaintId: string,
  input: { status: FrontendStatus }
): Promise<ApiComplaint> {
  const body: { status: ReturnType<typeof toBackendStatus>; closureReason?: string } = {
    status: toBackendStatus(input.status),
  };
  if (input.status === "rejected") body.closureReason = "Closed with reasons";
  const payload = await request<RawApiSuccess<RawCase>>(`/cases/${complaintId}/status`, {
    method: "PATCH",
    token,
    body,
  });
  return mapCase(unwrapData<RawCase>(payload));
}

export interface ComplaintStats {
  activeCases: number;
  avgResponseHours: number;
  resolutionRate: number;
  overdueCases: number;
  activeCasesChange?: number;
  avgResponseHoursChange?: number;
  resolutionRateChange?: number;
  overdueCasesChange?: number;
}

export interface ComplaintStatsWithTrends extends ComplaintStats {
  activeCasesChange: number;
  avgResponseHoursChange: number;
  resolutionRateChange: number;
  overdueCasesChange: number;
}

export interface NavigatorUpdate {
  id: string;
  complaintId: string;
  complaintTitle: string;
  navigatorName: string;
  navigatorEmail: string;
  oldStatus: string;
  newStatus: string;
  updatedAt: string;
}

async function getScopedLocationContext(token: string, district?: string) {
  await ensureLocationCache(token);
  const locationId = await resolveLocationId(district, token);
  const selectedLocation = getLocationById(locationId);
  const isMetroDistrict = selectedLocation?.type === "METRO_DISTRICT";
  const childTownIds = isMetroDistrict ? getChildTownIds(locationId) : [];

  return {
    locationId,
    isMetroDistrict,
    childTownIds,
  };
}

export async function getComplaintStats(
  token: string,
  options?: { district?: string }
): Promise<ComplaintStatsWithTrends> {
  const { locationId, isMetroDistrict, childTownIds } =
    await getScopedLocationContext(token, options?.district);

  if (!isMetroDistrict) {
    const payload = await request<RawApiSuccess<ComplaintStatsWithTrends>>(
      "/analytics/stats",
      {
        token,
        query: { locationId },
      }
    );
    return unwrapData<ComplaintStatsWithTrends>(payload);
  }

  const stats = await Promise.all(
    childTownIds.map(async (townId) => {
      const payload = await request<RawApiSuccess<ComplaintStatsWithTrends>>(
        "/analytics/stats",
        {
          token,
          query: { locationId: townId },
        }
      );
      return unwrapData<ComplaintStatsWithTrends>(payload);
    })
  );

  const totalActiveCases = stats.reduce(
    (sum, item) => sum + (item.activeCases ?? 0),
    0
  );
  const responseWeight = totalActiveCases || stats.length || 1;

  return {
    activeCases: totalActiveCases,
    avgResponseHours:
      stats.reduce(
        (sum, item) =>
          sum + (item.avgResponseHours ?? 0) * (item.activeCases ?? 1),
        0
      ) / responseWeight,
    resolutionRate:
      stats.reduce(
        (sum, item) =>
          sum + (item.resolutionRate ?? 0) * (item.activeCases ?? 1),
        0
      ) / responseWeight,
    overdueCases: stats.reduce(
      (sum, item) => sum + (item.overdueCases ?? 0),
      0
    ),
    activeCasesChange: stats.reduce(
      (sum, item) => sum + (item.activeCasesChange ?? 0),
      0
    ),
    avgResponseHoursChange:
      stats.reduce(
        (sum, item) =>
          sum + (item.avgResponseHoursChange ?? 0) * (item.activeCases ?? 1),
        0
      ) / responseWeight,
    resolutionRateChange:
      stats.reduce(
        (sum, item) =>
          sum + (item.resolutionRateChange ?? 0) * (item.activeCases ?? 1),
        0
      ) / responseWeight,
    overdueCasesChange: stats.reduce(
      (sum, item) => sum + (item.overdueCasesChange ?? 0),
      0
    ),
  };
}

export async function getNavigatorUpdates(
  token: string,
  options?: { district?: string; page?: number; pageSize?: number }
): Promise<NavigatorUpdate[]> {
  const { locationId, isMetroDistrict, childTownIds } =
    await getScopedLocationContext(token, options?.district);
  const mapUpdate = (item: {
    id: string;
    caseId: string;
    caseCode: string;
    agentName: string;
    agentEmail: string;
    oldStatus: string;
    newStatus: string;
    updatedAt: string;
  }) => ({
    id: item.id,
    complaintId: item.caseId,
    complaintTitle: `Case ${item.caseCode}`,
    navigatorName: item.agentName,
    navigatorEmail: item.agentEmail,
    oldStatus: fromBackendStatus(item.oldStatus),
    newStatus: fromBackendStatus(item.newStatus),
    updatedAt: item.updatedAt,
  });

  if (!isMetroDistrict) {
    const payload = await request<
      RawPaginated<{
        id: string;
        caseId: string;
        caseCode: string;
        agentName: string;
        agentEmail: string;
        oldStatus: string;
        newStatus: string;
        updatedAt: string;
      }>
    >("/analytics/recent-activity", {
      token,
      query: {
        locationId,
        page: options?.page ?? 1,
        pageSize: options?.pageSize ?? 10,
      },
    });
    return (payload.rows ?? []).map(mapUpdate);
  }

  const pages = await Promise.all(
    childTownIds.map((townId) =>
      request<
        RawPaginated<{
          id: string;
          caseId: string;
          caseCode: string;
          agentName: string;
          agentEmail: string;
          oldStatus: string;
          newStatus: string;
          updatedAt: string;
        }>
      >("/analytics/recent-activity", {
        token,
        query: { locationId: townId, page: 1, pageSize: 20 },
      })
    )
  );

  const merged = pages
    .flatMap((page) => page.rows ?? [])
    .sort((a, b) => +new Date(b.updatedAt) - +new Date(a.updatedAt));

  const start = ((options?.page ?? 1) - 1) * (options?.pageSize ?? 10);
  return merged.slice(start, start + (options?.pageSize ?? 10)).map(mapUpdate);
}

export async function getOverdueComplaints(
  token: string,
  district?: string
): Promise<ApiComplaint[]> {
  const { locationId, isMetroDistrict, childTownIds } =
    await getScopedLocationContext(token, district);

  if (!isMetroDistrict) {
    const payload = await request<RawApiSuccess<RawCase[]>>(
      "/analytics/overdue-cases",
      { token, query: { locationId } }
    );
    return unwrapArray<RawCase>(payload).map(mapCase);
  }

  const results = await Promise.all(
    childTownIds.map((townId) =>
      request<RawApiSuccess<RawCase[]>>("/analytics/overdue-cases", {
        token,
        query: { locationId: townId },
      })
    )
  );

  const seen = new Set<string>();
  return results
    .flatMap((payload) => unwrapArray<RawCase>(payload))
    .filter((item) => {
      if (seen.has(item.id)) return false;
      seen.add(item.id);
      return true;
    })
    .map(mapCase);
}

export async function getCasesByAssembly(token: string) {
  const payload = await request<
    RawApiSuccess<
      Array<{
        location: string;
        total: number;
        received: number;
        assigned: number;
        inProgress: number;
        resolved: number;
        closedWithReasons: number;
        escalated: number;
      }>
    >
  >("/analytics/cases-by-location", { token });
  const rows =
    unwrapData<
      Array<{
        location: string;
        total: number;
        received: number;
        assigned: number;
        inProgress: number;
        resolved: number;
        closedWithReasons: number;
        escalated: number;
      }>
    >(payload) ?? [];
  return rows.map((row) => ({
    assembly: row.location,
    total: row.total,
    pending: row.received,
    inProgress: row.assigned + row.inProgress,
    resolved: row.resolved,
    rejected: row.closedWithReasons,
  }));
}

export async function getCasesByLocation(token: string) {
  const rows = await getCasesByAssembly(token);
  return rows.map((row) => ({ ...row, location: row.assembly }));
}

export async function getCasesByCategory(token: string, district?: string) {
  const { locationId, isMetroDistrict, childTownIds } =
    await getScopedLocationContext(token, district);

  const rows = !isMetroDistrict
    ? unwrapArray<{ category: string; count: number }>(
        await request<RawApiSuccess<Array<{ category: string; count: number }>>>(
          "/analytics/cases-by-category",
          { token, query: { locationId } }
        )
      )
    : (
        await Promise.all(
          childTownIds.map(async (townId) =>
            unwrapArray<{ category: string; count: number }>(
              await request<
                RawApiSuccess<Array<{ category: string; count: number }>>
              >("/analytics/cases-by-category", {
                token,
                query: { locationId: townId },
              })
            )
          )
        )
      ).flat();

  const grouped = rows.reduce<Record<string, number>>((acc, row) => {
    acc[row.category] = (acc[row.category] ?? 0) + row.count;
    return acc;
  }, {});

  return Object.entries(grouped).map(([category, count]) => ({
    category: toDisplayLabel(category),
    count,
  }));
}

export async function getCasesByStatus(token: string, district?: string) {
  const { locationId, isMetroDistrict, childTownIds } =
    await getScopedLocationContext(token, district);

  const rows = !isMetroDistrict
    ? unwrapArray<{ status: string; count: number; percentage: number }>(
        await request<
          RawApiSuccess<Array<{ status: string; count: number; percentage: number }>>
        >("/analytics/cases-by-status", {
          token,
          query: { locationId },
        })
      )
    : (
        await Promise.all(
          childTownIds.map(async (townId) =>
            unwrapArray<{ status: string; count: number; percentage: number }>(
              await request<
                RawApiSuccess<
                  Array<{ status: string; count: number; percentage: number }>
                >
              >("/analytics/cases-by-status", {
                token,
                query: { locationId: townId },
              })
            )
          )
        )
      ).flat();

  const grouped = rows.reduce<Record<string, { status: string; count: number }>>((acc, row) => {
    const label = toDisplayStatus(row.status);
    if (!acc[label]) {
      acc[label] = { status: label, count: 0 };
    }
    acc[label].count += row.count;
    return acc;
  }, {});

  const merged = Object.values(grouped);
  const total = merged.reduce((sum, row) => sum + row.count, 0);

  return merged.map((row) => ({
    status: row.status,
    count: row.count,
    percentage: total > 0 ? (row.count / total) * 100 : 0,
  }));
}

export async function getCasesTrend(token: string, district?: string) {
  const { locationId, isMetroDistrict, childTownIds } =
    await getScopedLocationContext(token, district);

  const rows = !isMetroDistrict
    ? unwrapArray<{ day: string; received: number; resolved: number }>(
        await request<
          RawApiSuccess<Array<{ day: string; received: number; resolved: number }>>
        >("/analytics/cases-trend", {
          token,
          query: { locationId },
        })
      )
    : (
        await Promise.all(
          childTownIds.map(async (townId) =>
            unwrapArray<{ day: string; received: number; resolved: number }>(
              await request<
                RawApiSuccess<
                  Array<{ day: string; received: number; resolved: number }>
                >
              >("/analytics/cases-trend", {
                token,
                query: { locationId: townId },
              })
            )
          )
        )
      ).flat();

  const grouped = rows.reduce<
    Record<string, { day: string; received: number; resolved: number }>
  >((acc, row) => {
    if (!acc[row.day]) {
      acc[row.day] = { day: row.day, received: 0, resolved: 0 };
    }
    acc[row.day].received += row.received;
    acc[row.day].resolved += row.resolved;
    return acc;
  }, {});

  return Object.values(grouped)
    .sort((a, b) => +new Date(a.day) - +new Date(b.day))
    .map((row) => ({
    date: new Date(row.day).toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
    }),
    submitted: row.received,
    resolved: row.resolved,
  }));
}

export async function getAssemblyPerformance(token: string) {
  const payload = await request<
    RawApiSuccess<Array<{ location: string; resolutionRate: number; avgResponseHours: number; activeCases: number }>>
  >("/analytics/location-performance", { token });
  return unwrapArray<{
    location: string;
    resolutionRate: number;
    avgResponseHours: number;
    activeCases: number;
  }>(payload).map((row) => ({
    assembly: row.location,
    resolutionRate: row.resolutionRate,
    avgResponseHours: row.avgResponseHours,
    activeCases: row.activeCases,
  }));
}

export async function getLocationPerformance(token: string) {
  const rows = await getAssemblyPerformance(token);
  return rows.map((row) => ({ ...row, location: row.assembly }));
}

export async function getResponseTimeDistribution(token: string, district?: string) {
  const { locationId, isMetroDistrict, childTownIds } =
    await getScopedLocationContext(token, district);

  const rows = !isMetroDistrict
    ? unwrapArray<{ bucket: string; count: number }>(
        await request<RawApiSuccess<Array<{ bucket: string; count: number }>>>(
          "/analytics/response-time-distribution",
          { token, query: { locationId } }
        )
      )
    : (
        await Promise.all(
          childTownIds.map(async (townId) =>
            unwrapArray<{ bucket: string; count: number }>(
              await request<
                RawApiSuccess<Array<{ bucket: string; count: number }>>
              >("/analytics/response-time-distribution", {
                token,
                query: { locationId: townId },
              })
            )
          )
        )
      ).flat();

  const grouped = rows.reduce<Record<string, number>>((acc, row) => {
    acc[row.bucket] = (acc[row.bucket] ?? 0) + row.count;
    return acc;
  }, {});

  return Object.entries(grouped).map(([bucket, count]) => ({ bucket, count }));
}

export async function getResolutionTimeByCategory(token: string, district?: string) {
  const { locationId, isMetroDistrict, childTownIds } =
    await getScopedLocationContext(token, district);

  const rows = !isMetroDistrict
    ? unwrapArray<{ category: string; avgDays: number; count: number }>(
        await request<
          RawApiSuccess<Array<{ category: string; avgDays: number; count: number }>>
        >("/analytics/resolution-time-by-category", {
          token,
          query: { locationId },
        })
      )
    : (
        await Promise.all(
          childTownIds.map(async (townId) =>
            unwrapArray<{ category: string; avgDays: number; count: number }>(
              await request<
                RawApiSuccess<
                  Array<{ category: string; avgDays: number; count: number }>
                >
              >("/analytics/resolution-time-by-category", {
                token,
                query: { locationId: townId },
              })
            )
          )
        )
      ).flat();

  const grouped = rows.reduce<
    Record<string, { totalDays: number; count: number }>
  >((acc, row) => {
    if (!acc[row.category]) {
      acc[row.category] = { totalDays: 0, count: 0 };
    }
    acc[row.category].totalDays += row.avgDays * row.count;
    acc[row.category].count += row.count;
    return acc;
  }, {});

  return Object.entries(grouped).map(([category, value]) => ({
    category: toDisplayLabel(category),
    avgDays: value.count > 0 ? value.totalDays / value.count : 0,
    count: value.count,
  }));
}

export async function getDistrictOfficerPerformance(token: string) {
  const payload = await request<
    RawApiSuccess<Array<{ name: string; totalCases: number; resolved: number; avgResponseHours: number; resolutionRate: number }>>
  >("/analytics/officer-performance", { token });
  return unwrapArray(payload);
}

export async function getWeeklyActivityPattern(token: string, district?: string) {
  const { locationId, isMetroDistrict, childTownIds } =
    await getScopedLocationContext(token, district);
  const trend = !isMetroDistrict
    ? unwrapArray<{ day: string; received: number; resolved: number }>(
        await request<
          RawApiSuccess<Array<{ day: string; received: number; resolved: number }>>
        >("/analytics/cases-trend", {
          token,
          query: { locationId },
        })
      )
    : (
        await Promise.all(
          childTownIds.map(async (townId) =>
            unwrapArray<{ day: string; received: number; resolved: number }>(
              await request<
                RawApiSuccess<
                  Array<{ day: string; received: number; resolved: number }>
                >
              >("/analytics/cases-trend", {
                token,
                query: { locationId: townId },
              })
            )
          )
        )
      ).flat();

  const days = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const aggregate: Record<string, { submitted: number; resolved: number }> = {
    Sun: { submitted: 0, resolved: 0 },
    Mon: { submitted: 0, resolved: 0 },
    Tue: { submitted: 0, resolved: 0 },
    Wed: { submitted: 0, resolved: 0 },
    Thu: { submitted: 0, resolved: 0 },
    Fri: { submitted: 0, resolved: 0 },
    Sat: { submitted: 0, resolved: 0 },
  };
  trend.forEach((entry) => {
    const day = days[new Date(entry.day).getDay()];
    aggregate[day].submitted += entry.received;
    aggregate[day].resolved += entry.resolved;
  });
  return days.map((day) => ({ day, ...aggregate[day] }));
}

export async function getEscalationAnalytics(token: string, district?: string) {
  const { locationId, isMetroDistrict, childTownIds } =
    await getScopedLocationContext(token, district);

  const data = !isMetroDistrict
    ? unwrapData<{
        totalEscalated: number;
        escalationRate: number;
        avgDaysBeforeEscalation: number;
        byCategory: { category: string; count: number; percentage: number }[];
      }>(
        await request<
          RawApiSuccess<{
            totalEscalated: number;
            escalationRate: number;
            avgDaysBeforeEscalation: number;
            byCategory: {
              category: string;
              count: number;
              percentage: number;
            }[];
          }>
        >("/analytics/escalations", { token, query: { locationId } })
      )
    : await (async () => {
        const rows = await Promise.all(
          childTownIds.map(async (townId) =>
            unwrapData<{
              totalEscalated: number;
              escalationRate: number;
              avgDaysBeforeEscalation: number;
              byCategory: {
                category: string;
                count: number;
                percentage: number;
              }[];
            }>(
              await request<
                RawApiSuccess<{
                  totalEscalated: number;
                  escalationRate: number;
                  avgDaysBeforeEscalation: number;
                  byCategory: {
                    category: string;
                    count: number;
                    percentage: number;
                  }[];
                }>
              >("/analytics/escalations", {
                token,
                query: { locationId: townId },
              })
            )
          )
        );

        const grouped = rows
          .flatMap((row) => row.byCategory ?? [])
          .reduce<Record<string, number>>((acc, row) => {
            acc[row.category] = (acc[row.category] ?? 0) + row.count;
            return acc;
          }, {});
        const totalEscalated = rows.reduce(
          (sum, row) => sum + (row.totalEscalated ?? 0),
          0
        );
        const byCategory = Object.entries(grouped).map(([category, count]) => ({
          category,
          count,
          percentage: totalEscalated > 0 ? (count / totalEscalated) * 100 : 0,
        }));
        return {
          totalEscalated,
          escalationRate:
            rows.reduce((sum, row) => sum + (row.escalationRate ?? 0), 0) /
            (rows.length || 1),
          avgDaysBeforeEscalation:
            rows.reduce(
              (sum, row) =>
                sum +
                (row.avgDaysBeforeEscalation ?? 0) *
                  (row.totalEscalated ?? 1),
              0
            ) / (totalEscalated || rows.length || 1),
          byCategory,
        };
      })();

  return {
    ...data,
    byCategory: (data.byCategory ?? []).map((row) => ({ ...row, category: toDisplayLabel(row.category) })),
  };
}

export async function getPublicStats(locationId?: string) {
  const payload = await request<
    RawApiSuccess<{
      totalCases: number;
      resolved: number;
      inProgress: number;
      assigned: number;
      received: number;
      byCategory: { category: string; count: number }[];
    }>
  >("/public/stats", { query: { locationId } });
  const data = unwrapData<{
    totalCases: number;
    resolved: number;
    inProgress: number;
    assigned: number;
    received: number;
    byCategory: { category: string; count: number }[];
  }>(payload);
  return {
    totalCases: data.totalCases,
    resolved: data.resolved,
    inProgress: (data.inProgress ?? 0) + (data.assigned ?? 0),
    pending: data.received ?? 0,
    byCategory: data.byCategory ?? [],
  };
}

export async function getLocations(): Promise<{ rows: ApiLocation[] }> {
  const payload = await request<RawPaginated<RawLocation>>("/locations", {
    query: { page: 1, pageSize: 100 },
  });
  return { rows: (payload.rows ?? []).map(mapLocation) };
}

export async function createLocation(
  token: string,
  input: {
    name: string;
    type: "METRO_DISTRICT" | "TOWN";
    parentLocationId?: string;
  }
): Promise<ApiLocation> {
  const payload = await request<RawApiSuccess<RawLocation>>("/locations", {
    method: "POST",
    token,
    body: input,
  });
  return mapLocation(unwrapData(payload));
}

export { isValidGhanaPhoneInput };
export {
  ApiError,
  type ApiLocation,
  type ApiUser,
  type ApiComplaint,
  type ApiDepartment,
};
