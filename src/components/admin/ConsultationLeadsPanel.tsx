import React, { useEffect, useMemo, useState } from 'react';
import {
  PhoneCall,
  Copy,
  Check,
  Search,
  RefreshCw,
  Trash2,
  Clock,
  BookOpen,
  Calendar,
  MessageSquare,
  CheckCircle2,
  UserCheck,
  PhoneIncoming,
  XCircle,
  Save,
  AlertCircle,
} from 'lucide-react';
import { useHSK } from '../../context/HSKContext';
import { ConsultationLead, ConsultationStatus } from '../../types/hsk';

const STATUS_META: Record<
  ConsultationStatus,
  { label: string; badgeClass: string; dotClass: string }
> = {
  new: {
    label: 'Chờ gọi điện',
    badgeClass: 'bg-amber-50 text-amber-800 border-amber-200',
    dotClass: 'bg-amber-500',
  },
  contacted: {
    label: 'Đã gọi tư vấn',
    badgeClass: 'bg-sky-50 text-sky-800 border-sky-200',
    dotClass: 'bg-sky-500',
  },
  enrolled: {
    label: 'Đã nhập học',
    badgeClass: 'bg-emerald-50 text-emerald-800 border-emerald-200',
    dotClass: 'bg-emerald-500',
  },
  cancelled: {
    label: 'Hủy / Không nghe máy',
    badgeClass: 'bg-slate-100 text-slate-600 border-slate-200',
    dotClass: 'bg-slate-400',
  },
};

function formatDateTimeVi(iso?: string): string {
  if (!iso) return 'Vừa xong';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat('vi-VN', {
    hour: '2-digit',
    minute: '2-digit',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(date);
}

function sanitizeTelHref(phone: string): string {
  return phone.replace(/[^0-9+]/g, '');
}

export const ConsultationLeadsPanel: React.FC = () => {
  const {
    consultationLeads,
    updateConsultationLead,
    deleteConsultationLead,
    refreshConsultationLeads,
  } = useHSK();

  useEffect(() => {
    refreshConsultationLeads().catch(() => {
      // Fallback to local state if offline or not signed in with admin token
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | ConsultationStatus>('all');
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [noteDrafts, setNoteDrafts] = useState<Record<string, string>>({});
  const [savingNoteId, setSavingNoteId] = useState<string | null>(null);
  const [savedNoteId, setSavedNoteId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  const counts = useMemo(() => {
    const summary = {
      total: consultationLeads.length,
      new: 0,
      contacted: 0,
      enrolled: 0,
      cancelled: 0,
    };
    for (const lead of consultationLeads) {
      if (lead.status === 'new') summary.new += 1;
      else if (lead.status === 'contacted') summary.contacted += 1;
      else if (lead.status === 'enrolled') summary.enrolled += 1;
      else if (lead.status === 'cancelled') summary.cancelled += 1;
    }
    return summary;
  }, [consultationLeads]);

  const filteredLeads = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return consultationLeads.filter((lead) => {
      if (statusFilter !== 'all' && lead.status !== statusFilter) return false;
      if (!q) return true;
      return (
        lead.fullName.toLowerCase().includes(q) ||
        lead.phone.toLowerCase().includes(q) ||
        lead.targetLevel.toLowerCase().includes(q) ||
        lead.schedule.toLowerCase().includes(q) ||
        (lead.note || '').toLowerCase().includes(q) ||
        (lead.adminNote || '').toLowerCase().includes(q)
      );
    });
  }, [consultationLeads, searchQuery, statusFilter]);

  const handleRefresh = async () => {
    setIsRefreshing(true);
    setErrorBanner(null);
    try {
      await refreshConsultationLeads();
    } catch (err: any) {
      setErrorBanner(err?.message || 'Không thể tải danh sách đăng ký từ Cloud.');
    } finally {
      setIsRefreshing(false);
    }
  };

  const handleCopyPhone = async (lead: ConsultationLead) => {
    try {
      await navigator.clipboard.writeText(lead.phone);
      setCopiedId(lead.id);
      setTimeout(() => {
        setCopiedId((prev) => (prev === lead.id ? null : prev));
      }, 2000);
    } catch {
      setErrorBanner('Trình duyệt không hỗ trợ sao chép tự động. Vui lòng chọn trực tiếp số điện thoại.');
    }
  };

  const handleStatusChange = async (lead: ConsultationLead, nextStatus: ConsultationStatus) => {
    setErrorBanner(null);
    try {
      await updateConsultationLead(lead.id, { status: nextStatus });
    } catch (err: any) {
      setErrorBanner(err?.message || 'Không thể cập nhật trạng thái tư vấn.');
    }
  };

  const handleSaveAdminNote = async (lead: ConsultationLead) => {
    const draft = noteDrafts[lead.id] ?? lead.adminNote ?? '';
    setSavingNoteId(lead.id);
    setErrorBanner(null);
    try {
      await updateConsultationLead(lead.id, { adminNote: draft.trim() });
      setSavedNoteId(lead.id);
      setTimeout(() => {
        setSavedNoteId((prev) => (prev === lead.id ? null : prev));
      }, 2200);
    } catch (err: any) {
      setErrorBanner(err?.message || 'Không thể lưu ghi chú tư vấn.');
    } finally {
      setSavingNoteId(null);
    }
  };

  const handleConfirmDelete = async (leadId: string) => {
    setErrorBanner(null);
    try {
      await deleteConsultationLead(leadId);
      setConfirmDeleteId(null);
    } catch (err: any) {
      setErrorBanner(err?.message || 'Không thể xóa bản ghi đăng ký này.');
    }
  };

  return (
    <div className="space-y-6">
      {/* Top KPI Summary Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <div className="bg-white rounded-2xl border border-[#EAE5DC] p-4 flex items-center gap-3.5">
          <div className="w-11 h-11 rounded-xl bg-[#FAF7F0] border border-[#EAE5DC] text-[#1C1E21] flex items-center justify-center shrink-0">
            <PhoneIncoming className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <div className="text-[12px] font-semibold text-slate-500 truncate">Tổng đăng ký</div>
            <div className="text-[22px] font-extrabold text-[#1C1E21] leading-tight tabular-nums">
              {counts.total}
            </div>
          </div>
        </div>

        <div className="bg-white rounded-2xl border border-amber-200/80 p-4 flex items-center gap-3.5">
          <div className="w-11 h-11 rounded-xl bg-amber-50 border border-amber-200 text-amber-700 flex items-center justify-center shrink-0">
            <Clock className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <div className="text-[12px] font-semibold text-amber-800 truncate">Chờ gọi điện</div>
            <div className="text-[22px] font-extrabold text-amber-700 leading-tight tabular-nums">
              {counts.new}
            </div>
          </div>
        </div>

        <div className="bg-white rounded-2xl border border-sky-200/80 p-4 flex items-center gap-3.5">
          <div className="w-11 h-11 rounded-xl bg-sky-50 border border-sky-200 text-sky-700 flex items-center justify-center shrink-0">
            <PhoneCall className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <div className="text-[12px] font-semibold text-sky-800 truncate">Đã gọi tư vấn</div>
            <div className="text-[22px] font-extrabold text-sky-700 leading-tight tabular-nums">
              {counts.contacted}
            </div>
          </div>
        </div>

        <div className="bg-white rounded-2xl border border-emerald-200/80 p-4 flex items-center gap-3.5">
          <div className="w-11 h-11 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-700 flex items-center justify-center shrink-0">
            <UserCheck className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <div className="text-[12px] font-semibold text-emerald-800 truncate">Đã nhập học</div>
            <div className="text-[22px] font-extrabold text-emerald-700 leading-tight tabular-nums">
              {counts.enrolled}
            </div>
          </div>
        </div>
      </div>

      {/* Filter & Search Toolbar */}
      <div className="bg-white rounded-2xl border border-[#EAE5DC] p-4 space-y-3.5">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="relative flex-1 min-w-0">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Tìm theo họ tên học viên, số điện thoại, khóa học hoặc ghi chú..."
              className="w-full pl-10 pr-4 py-2.5 min-h-[42px] rounded-xl border border-[#EAE5DC] bg-[#FAF7F0] focus:bg-white focus:border-[#C85A43] focus:outline-none text-[13.5px] font-medium"
            />
          </div>

          <button
            type="button"
            onClick={handleRefresh}
            disabled={isRefreshing}
            className="px-4 py-2.5 min-h-[42px] rounded-xl border border-[#EAE5DC] bg-[#FAF7F0] hover:bg-white hover:border-[#C85A43] text-[#1C1E21] font-bold text-[13px] inline-flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-60 shrink-0"
          >
            <RefreshCw className={`w-4 h-4 ${isRefreshing ? 'animate-spin' : ''}`} />
            <span>{isRefreshing ? 'Đang tải...' : 'Làm mới danh sách'}</span>
          </button>
        </div>

        {/* Status Filter Pills */}
        <div className="flex flex-wrap items-center gap-2">
          {(
            [
              { id: 'all', label: `Tất cả (${counts.total})` },
              { id: 'new', label: `Chờ gọi điện (${counts.new})` },
              { id: 'contacted', label: `Đã gọi tư vấn (${counts.contacted})` },
              { id: 'enrolled', label: `Đã nhập học (${counts.enrolled})` },
              { id: 'cancelled', label: `Hủy (${counts.cancelled})` },
            ] as Array<{ id: 'all' | ConsultationStatus; label: string }>
          ).map((tab) => {
            const active = statusFilter === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setStatusFilter(tab.id)}
                className={`px-3.5 py-1.5 min-h-[36px] rounded-xl text-[12.5px] font-bold border transition-colors cursor-pointer tabular-nums ${
                  active
                    ? 'bg-[#C85A43] text-white border-[#C85A43]'
                    : 'bg-[#FAF7F0] text-slate-700 border-[#EAE5DC] hover:border-[#C85A43]/60'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        {errorBanner && (
          <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-700 text-[13px] font-semibold flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{errorBanner}</span>
          </div>
        )}
      </div>

      {/* Leads List */}
      {filteredLeads.length === 0 ? (
        <div className="bg-white rounded-2xl border border-[#EAE5DC] p-10 text-center space-y-3">
          <div className="w-14 h-14 rounded-2xl bg-[#FAF7F0] border border-[#EAE5DC] text-[#C85A43] flex items-center justify-center mx-auto">
            <PhoneCall className="w-7 h-7" />
          </div>
          <h3 className="text-[16.5px] font-extrabold text-[#1C1E21]">
            {consultationLeads.length === 0
              ? 'Chưa có học viên nào đăng ký tư vấn'
              : 'Không tìm thấy học viên phù hợp bộ lọc'}
          </h3>
          <p className="text-[13.5px] text-slate-500 max-w-md mx-auto leading-relaxed">
            {consultationLeads.length === 0
              ? 'Khi học viên điền biểu mẫu "Đăng ký tư vấn" ở Trang Chủ, thông tin họ tên, số điện thoại và khóa học quan tâm sẽ tự động hiển thị tại đây để bạn gọi điện tư vấn.'
              : 'Thử xóa từ khóa tìm kiếm hoặc chuyển sang bộ lọc "Tất cả" để xem toàn bộ danh sách đăng ký.'}
          </p>
        </div>
      ) : (
        <div className="space-y-3.5">
          {filteredLeads.map((lead) => {
            const statusInfo = STATUS_META[lead.status] || STATUS_META.new;
            const currentNote = noteDrafts[lead.id] ?? lead.adminNote ?? '';
            const isNoteDirty = currentNote.trim() !== (lead.adminNote || '').trim();
            const isDeletingThis = confirmDeleteId === lead.id;

            return (
              <article
                key={lead.id}
                className="bg-white rounded-2xl border border-[#EAE5DC] p-4 sm:p-5 space-y-4 transition-colors hover:border-[#D7CFC2]"
              >
                {/* Row 1: Student identity + Quick Call / Copy + Status Selector */}
                <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
                  <div className="min-w-0 flex-1 space-y-2">
                    <div className="flex flex-wrap items-center gap-2.5">
                      <h4 className="text-[16px] font-extrabold text-[#1C1E21] break-words">
                        {lead.fullName}
                      </h4>
                      <span
                        className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-lg text-[11.5px] font-bold border ${statusInfo.badgeClass}`}
                      >
                        <span className={`w-1.5 h-1.5 rounded-full ${statusInfo.dotClass}`} />
                        {statusInfo.label}
                      </span>
                      <span className="inline-flex items-center gap-1 text-[12px] font-medium text-slate-500 tabular-nums">
                        <Clock className="w-3.5 h-3.5" />
                        {formatDateTimeVi(lead.createdAt)}
                      </span>
                    </div>

                    {/* Phone & Quick Action Buttons */}
                    <div className="flex flex-wrap items-center gap-2 pt-0.5">
                      <a
                        href={`tel:${sanitizeTelHref(lead.phone)}`}
                        className="inline-flex items-center gap-2 px-3.5 py-2 min-h-[40px] rounded-xl bg-[#C85A43] hover:bg-[#B24A34] text-white font-bold text-[13.5px] transition-colors tabular-nums"
                      >
                        <PhoneCall className="w-4 h-4 shrink-0" />
                        <span>Gọi {lead.phone}</span>
                      </a>

                      <button
                        type="button"
                        onClick={() => handleCopyPhone(lead)}
                        className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[40px] rounded-xl border border-[#EAE5DC] bg-[#FAF7F0] hover:bg-white hover:border-[#C85A43] text-[#1C1E21] font-bold text-[12.5px] transition-colors cursor-pointer"
                      >
                        {copiedId === lead.id ? (
                          <>
                            <Check className="w-4 h-4 text-emerald-600" />
                            <span className="text-emerald-700">Đã sao chép</span>
                          </>
                        ) : (
                          <>
                            <Copy className="w-4 h-4 text-slate-500" />
                            <span>Sao chép SĐT</span>
                          </>
                        )}
                      </button>
                    </div>
                  </div>

                  {/* Right Side: Status Dropdown + Delete */}
                  <div className="flex flex-wrap sm:flex-nowrap items-center gap-2 shrink-0">
                    <label className="sr-only" htmlFor={`status-${lead.id}`}>
                      Trạng thái tư vấn
                    </label>
                    <select
                      id={`status-${lead.id}`}
                      value={lead.status}
                      onChange={(e) =>
                        handleStatusChange(lead, e.target.value as ConsultationStatus)
                      }
                      className="px-3 py-2 min-h-[40px] rounded-xl border border-[#EAE5DC] bg-[#FAF7F0] focus:bg-white focus:border-[#C85A43] focus:outline-none text-[13px] font-bold text-[#1C1E21] cursor-pointer"
                    >
                      <option value="new">Chờ gọi điện</option>
                      <option value="contacted">Đã gọi tư vấn</option>
                      <option value="enrolled">Đã nhập học</option>
                      <option value="cancelled">Hủy / Không nghe máy</option>
                    </select>

                    {isDeletingThis ? (
                      <div className="inline-flex items-center gap-1.5 bg-red-50 border border-red-200 rounded-xl p-1">
                        <button
                          type="button"
                          onClick={() => handleConfirmDelete(lead.id)}
                          className="px-2.5 py-1.5 rounded-lg bg-red-600 hover:bg-red-700 text-white text-[12px] font-bold cursor-pointer"
                        >
                          Xác nhận xóa
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(null)}
                          className="px-2.5 py-1.5 rounded-lg bg-white text-slate-700 border border-slate-200 text-[12px] font-bold cursor-pointer"
                        >
                          Hủy
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(lead.id)}
                        aria-label={`Xóa đăng ký của ${lead.fullName}`}
                        className="w-10 h-10 rounded-xl border border-[#EAE5DC] hover:border-red-300 hover:bg-red-50 text-slate-400 hover:text-red-600 flex items-center justify-center transition-colors cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                </div>

                {/* Row 2: Course & Schedule Details */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 p-3.5 rounded-xl bg-[#FAF7F0] border border-[#EAE5DC]/80 text-[13px]">
                  <div className="flex items-start gap-2 min-w-0">
                    <BookOpen className="w-4 h-4 text-[#C85A43] shrink-0 mt-0.5" />
                    <div className="min-w-0">
                      <span className="text-slate-500 font-semibold">Khóa học quan tâm: </span>
                      <span className="font-bold text-[#1C1E21] break-words">{lead.targetLevel}</span>
                    </div>
                  </div>
                  <div className="flex items-start gap-2 min-w-0">
                    <Calendar className="w-4 h-4 text-[#C85A43] shrink-0 mt-0.5" />
                    <div className="min-w-0">
                      <span className="text-slate-500 font-semibold">Khung giờ dự kiến: </span>
                      <span className="font-bold text-[#1C1E21] break-words">{lead.schedule}</span>
                    </div>
                  </div>
                  {lead.note && (
                    <div className="md:col-span-2 flex items-start gap-2 pt-1 border-t border-[#EAE5DC]/70 min-w-0">
                      <MessageSquare className="w-4 h-4 text-slate-500 shrink-0 mt-0.5" />
                      <div className="min-w-0">
                        <span className="text-slate-500 font-semibold">Lời nhắn của học viên: </span>
                        <span className="text-[#1C1E21] break-words">{lead.note}</span>
                      </div>
                    </div>
                  )}
                </div>

                {/* Row 3: Advisor Call Note */}
                <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
                  <input
                    type="text"
                    value={currentNote}
                    onChange={(e) =>
                      setNoteDrafts((prev) => ({ ...prev, [lead.id]: e.target.value }))
                    }
                    placeholder="Ghi chú sau khi gọi tư vấn (VD: Đã hẹn học thử tối thứ 4, gửi tài liệu Zalo...)"
                    className="flex-1 min-w-0 px-3.5 py-2 min-h-[40px] rounded-xl border border-[#EAE5DC] bg-white focus:border-[#C85A43] focus:outline-none text-[13px]"
                  />
                  <button
                    type="button"
                    onClick={() => handleSaveAdminNote(lead)}
                    disabled={savingNoteId === lead.id || (!isNoteDirty && savedNoteId !== lead.id)}
                    className={`px-4 py-2 min-h-[40px] rounded-xl font-bold text-[13px] inline-flex items-center justify-center gap-1.5 transition-colors shrink-0 ${
                      savedNoteId === lead.id
                        ? 'bg-emerald-600 text-white'
                        : isNoteDirty
                        ? 'bg-[#1C1E21] hover:bg-black text-white cursor-pointer'
                        : 'bg-slate-100 text-slate-400 cursor-not-allowed'
                    }`}
                  >
                    {savedNoteId === lead.id ? (
                      <>
                        <CheckCircle2 className="w-4 h-4" />
                        <span>Đã lưu ghi chú</span>
                      </>
                    ) : (
                      <>
                        <Save className="w-4 h-4" />
                        <span>{savingNoteId === lead.id ? 'Đang lưu...' : 'Lưu ghi chú'}</span>
                      </>
                    )}
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Helpful footnote for cancelled count if non-zero */}
      {counts.cancelled > 0 && statusFilter === 'all' && (
        <div className="text-[12px] text-slate-500 flex items-center gap-1.5">
          <XCircle className="w-3.5 h-3.5" />
          <span>Hiện có {counts.cancelled} yêu cầu ở trạng thái Hủy / Không nghe máy.</span>
        </div>
      )}
    </div>
  );
};
