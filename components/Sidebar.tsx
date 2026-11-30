import React, { useId, useState } from 'react';
import { LayoutGroup, motion } from 'framer-motion';
import { Layout, Database, Play, Search, Upload, X, BarChart2, MessageSquare, LogOut, Users, Crown, Pencil, Eye, GitMerge, Wrench, Sparkles, KeyRound, Check, AlertTriangle, Loader2, ChevronRight, Lightbulb, Bell, Activity, Zap, Shield, Gamepad2, Settings, Wand2, Beaker, SlidersHorizontal, Table2, BookOpen, Compass } from 'lucide-react';
import { Tab, UserRole } from '../types';
import { useAuthStore, ROLE_PERMISSIONS } from '../store/useAuthStore';
import { useAlertStore } from '../store/useAlertStore';
import { Tooltip } from './Tooltip';
import { PageInfoButton, PageKey } from './PageInfoButton';
import classNames from 'clsx';
import { useTheme } from './ThemeProvider';
import { AccountDialog } from './AccountDialog';
import { PlanSection } from './PlanSection';
import { useAppStore } from '../store/useAppStore';
import { isGuestPrimaryTab, isGuestUser } from '../services/guestAccessPolicy';

interface SidebarProps {
    activeTab: Tab;
    onTabChange: (tab: Tab) => void;
    onToggle: () => void;
    onOpenUserManagement?: () => void;
    hasVisualResult?: boolean;
    onDataStory?: () => void;
    onOpenTabManager?: () => void;
}

export const Sidebar: React.FC<SidebarProps> = ({ activeTab, onTabChange, onToggle, onOpenUserManagement, hasVisualResult, onDataStory, onOpenTabManager }) => {
    const { currentUser, logout } = useAuthStore();
    const { unreadCount } = useAlertStore();
    const { theme } = useTheme();
    const isDark = theme === 'dark';
    const userRole = currentUser?.role || UserRole.VIEWER;
    const isGuest = isGuestUser(currentUser);
    const perms = ROLE_PERMISSIONS[userRole];
    const hiddenTabs = useAppStore((s: any) => s.hiddenTabs) || [];

    // "Your account": password, download my data, delete my account.
    // Coming back from the payment page opens "Your account" with what happened.
    const billingReturn = (() => { try { return new URLSearchParams(window.location.search).get('billing') || ''; } catch { return ''; } })();
    const [showAccount, setShowAccount] = useState(Boolean(billingReturn));
    const billingNotice = billingReturn === 'success' ? 'Thank you: your plan is active. It can take a few seconds to show here.'
        : billingReturn === 'cancelled' ? 'No payment was taken.' : '';
    const forgetDeletedAccount = useAuthStore(s => s.forgetDeletedAccount);

    // Legacy dataset-preparation routes all live inside Dataset Workspace, so
    // that nav item stays highlighted while any of them is open.
    const exploreDataTabs = [Tab.COLUMN_MAPPING, Tab.ETL, Tab.DATA_STUDIO, Tab.SCHEMA, Tab.DATASET_SUMMARY];
    const isExploreActive = exploreDataTabs.includes(activeTab);
    // Two Sidebars can be mounted at once (desktop + mobile drawer); a per-instance
    // LayoutGroup keeps each one's sliding highlight independent.
    const navGroupId = useId();

    const API_BASE = import.meta.env.VITE_API_URL || 'http://localhost:5002/api';



    // Navigation, simplified: the everyday places up front, in the order people
    // use them; everything else one click away under "More tools" and "Admin".
    // Tab ids, permissions and guest filtering are unchanged, so every page and
    // saved link behaves as before.
    const mainItems = [
        { id: Tab.DASHBOARD, label: 'Dashboard', icon: Layout, tooltip: 'Your pinned charts, arranged as a dashboard.' },
        { id: Tab.QUICK_INSIGHTS, label: 'Discover', icon: Compass, requiresCreateVisuals: true, tooltip: 'What stands out in your data — drops, spikes, outliers — explained, with no question needed.' },
        { id: Tab.BUILDER, label: 'Question Builder', icon: Search, requiresCreateVisuals: true, tooltip: 'Pick what to show and how to split it, or type a question.' },
        { id: Tab.AI_SQL, label: 'AI SQL', icon: Sparkles, requiresCreateVisuals: true, tooltip: 'Ask in your own words; the answer is checked against your rows.' },
        ...(hasVisualResult ? [{ id: Tab.VISUAL_PREVIEW, label: 'Visual Result', icon: BarChart2, requiresCreateVisuals: true, sub: true, tooltip: 'Your latest AI SQL answer as a chart.' }] : []),
        { id: Tab.DATASET_SUMMARY, label: 'Dataset Workspace', icon: Table2, activeAlso: exploreDataTabs, tooltip: 'See your rows, columns and how they were cleaned.' },
        { id: Tab.ALERTS, label: 'Monitoring', icon: Bell, badge: unreadCount, tooltip: 'Get told when a number crosses a line or a trend changes.' },
    ];

    const moreItems = [
        ...(onDataStory && !hiddenTabs.includes('DATA_STORY') ? [{ id: 'DATA_STORY', label: 'Data Story', icon: BookOpen, requiresCreateVisuals: true, action: onDataStory, tooltip: 'A short story of what your data says, page by page.' }] : []),
        { id: Tab.SMART_QUESTIONS, label: 'Smart Insights', icon: Lightbulb, requiresCreateVisuals: true, tooltip: 'Questions picked for your data; click one to run it.' },
        { id: Tab.DERIVED_COLUMNS, label: 'Derived Columns', icon: Wand2, requiresCreateVisuals: true, tooltip: 'Make new measures from your columns, e.g. profit = revenue − cost.' },
        { id: Tab.CUSTOM_QUESTIONS, label: 'Custom Questions', icon: Wrench, requiresManageQuestions: true, tooltip: 'Write questions in SQL for everyone to use. Admin only.' },
        { id: Tab.GAME, label: 'GAFS Challenge', icon: Gamepad2, tooltip: 'Learn how every chart is made, in a short game.' },
    ];

    const adminItems = userRole === UserRole.ADMIN ? [
        ...(perms.canManageUsers && onOpenUserManagement ? [{ id: 'MANAGE_USERS', label: 'Manage Users', icon: Users, action: onOpenUserManagement, tooltip: 'Invite people and set what they can do.' }] : []),
        ...(onOpenTabManager ? [{ id: 'MANAGE_TABS', label: 'Manage Tabs', icon: Settings, action: onOpenTabManager, tooltip: 'Choose which pages people see.' }] : []),
        { id: Tab.USER_INSIGHTS, label: 'User Insights', icon: Activity, requiresManageUsers: true, tooltip: 'Who uses what: logins, questions, uploads.' },
        { id: Tab.BENCHMARK, label: 'Benchmark Lab', icon: Beaker, tooltip: 'Run the AI SQL accuracy benchmark.' },
        { id: Tab.AI_SQL_ENGINES, label: 'AI SQL Engines', icon: SlidersHorizontal, tooltip: 'Control how AI SQL reasons, checks and repairs.' },
    ] : [];

    // Folded groups remember whether they're open, and open by themselves
    // when you're on one of their pages.
    const [openGroups, setOpenGroups] = useState<Record<string, boolean>>(() => {
        try { return JSON.parse(localStorage.getItem('qi-nav-groups') || '{}') || {}; } catch { return {}; }
    });
    const toggleGroup = (key: string) => setOpenGroups(prev => {
        const next = { ...prev, [key]: !prev[key] };
        try { localStorage.setItem('qi-nav-groups', JSON.stringify(next)); } catch { /* private mode */ }
        return next;
    });

    const filterItems = (items: any[]) => items.filter(item => {
        // Guest contributors always receive the same intentionally small
        // onboarding navigation, independent of admin tab customisation.
        if (isGuest) return !item.action && isGuestPrimaryTab(item.id);
        if (item.requiresUpload && !perms.canUpload) return false;
        if (item.requiresEditSchema && !perms.canEditSchema) return false;
        if (item.requiresCreateVisuals && !perms.canCreateVisuals) return false;
        if (item.requiresManageQuestions && !perms.canManageQuestions) return false;
        // Admin-controlled global tab visibility
        if (hiddenTabs.includes(item.id)) return false;
        return true;
    });

    const getRoleIcon = (role: UserRole) => {
        switch (role) {
            case UserRole.ADMIN: return <Crown className="w-3 h-3" />;
            case UserRole.CONTRIBUTOR: return <Pencil className="w-3 h-3" />;
            case UserRole.VIEWER: return <Eye className="w-3 h-3" />;
        }
    };

    const getRoleBadgeClasses = (role: UserRole) => {
        if (isDark) {
            switch (role) {
                case UserRole.ADMIN: return 'bg-rose-500/15 text-rose-400 border-rose-500/20';
                case UserRole.CONTRIBUTOR: return 'bg-violet-500/15 text-violet-400 border-violet-500/20';
                case UserRole.VIEWER: return 'bg-cyan-500/15 text-cyan-400 border-cyan-500/20';
            }
        }
        switch (role) {
            case UserRole.ADMIN: return 'bg-rose-50 text-rose-600 border-rose-200';
            case UserRole.CONTRIBUTOR: return 'bg-violet-50 text-violet-600 border-violet-200';
            case UserRole.VIEWER: return 'bg-sky-50 text-sky-600 border-sky-200';
        }
    };

    const renderNavItem = (item: any) => {
        const isActive = activeTab === item.id || (item.activeAlso?.includes(activeTab) ?? false);
        return (
            <Tooltip key={item.id} text={item.tooltip || ''} position="right" delay={400}>
                <button
                    onClick={() => (item.action ? item.action() : onTabChange(item.id))}
                    aria-current={isActive ? 'page' : undefined}
                    className={classNames(
                        "qi-nav-item w-full flex items-center gap-3 px-3 py-2 rounded-xl transition-colors duration-150 group relative text-[13.5px] font-medium",
                        item.sub && "qi-nav-sub",
                        isActive
                            ? isDark ? "text-violet-200" : "text-violet-700"
                            : isDark
                                ? "text-gray-400 hover:bg-white/[0.04] hover:text-gray-200"
                                : "text-gray-600 hover:bg-gray-100/80 hover:text-gray-900"
                    )}
                >
                    {/* Active highlight glides between items (shared layout animation). */}
                    {isActive && (
                        <>
                            <motion.span
                                layoutId="qi-nav-active-pill"
                                className="qi-nav-active-pill"
                                transition={{ type: 'spring', stiffness: 520, damping: 40, mass: 0.8 }}
                                aria-hidden="true"
                            />
                            <motion.span
                                layoutId="qi-nav-active-bar"
                                className="qi-nav-active-bar"
                                transition={{ type: 'spring', stiffness: 520, damping: 40, mass: 0.8 }}
                                aria-hidden="true"
                            />
                        </>
                    )}

                    <span className={classNames(
                        "qi-nav-icon relative w-7 h-7 rounded-lg flex items-center justify-center transition-colors duration-150 shrink-0",
                        isActive
                            ? isDark ? "bg-violet-500/20 text-violet-300" : "bg-white text-violet-600 shadow-sm"
                            : isDark ? "bg-white/[0.04] text-gray-500 group-hover:bg-white/[0.07] group-hover:text-gray-300" : "bg-gray-100 text-gray-400 group-hover:bg-white group-hover:text-gray-600"
                    )}>
                        <item.icon className="w-[15px] h-[15px]" />
                    </span>
                    <span className="relative">{item.label}</span>
                    {/* Info button — appears on hover */}
                    {!item.action && <span
                        className="qi-nav-info relative ml-auto opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100 transition-opacity duration-150"
                        onClick={e => e.stopPropagation()}
                    >
                        <PageInfoButton pageKey={item.id as PageKey} />
                    </span>}
                    {item.badge > 0 && (
                        <span className="relative ml-auto flex items-center gap-1">
                            <span className="relative flex h-2 w-2">
                                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-red-400 opacity-75" />
                                <span className="relative inline-flex rounded-full h-2 w-2 bg-red-500" />
                            </span>
                            <span className={`text-[11px] font-bold ${isDark ? 'text-red-400' : 'text-red-500'}`}>{item.badge}</span>
                        </span>
                    )}
                </button>
            </Tooltip>
        );
    };

    const renderGroup = (key: string, label: string, icon: React.ReactNode, items: any[]) => {
        const shown = filterItems(items);
        if (!shown.length) return null;
        const holdsActive = shown.some(item => activeTab === item.id || (item.activeAlso?.includes(activeTab) ?? false));
        const open = Boolean(openGroups[key]) || holdsActive;
        const listId = `${navGroupId}-${key}`;
        return (
            <div className="qi-nav-group">
                <button
                    type="button"
                    className="qi-nav-group-toggle"
                    aria-expanded={open}
                    aria-controls={listId}
                    onClick={() => toggleGroup(key)}
                >
                    <span className="qi-nav-group-icon" aria-hidden>{icon}</span>
                    <span>{label}</span>
                    <span className="qi-nav-group-count">{shown.length}</span>
                    <ChevronRight className={classNames('qi-nav-group-chevron w-3.5 h-3.5', open && 'is-open')} aria-hidden />
                </button>
                {open && (
                    <div id={listId} role="group" aria-label={label} className="space-y-0.5 mt-0.5">
                        {shown.map(renderNavItem)}
                    </div>
                )}
            </div>
        );
    };

    const initials = currentUser ? currentUser.name.split(' ').map(n => n[0]).join('').toUpperCase().slice(0, 2) : '';
    const canAddData = !isGuest ? (perms.canUpload && !hiddenTabs.includes(Tab.UPLOAD)) : isGuestPrimaryTab(Tab.UPLOAD);

    return (
        <div className="app-sidebar-content qi-nav flex flex-col h-full p-3">
            {/* Header */}
            <div className="flex items-center justify-between mb-3 px-1">
                <div className="flex items-center gap-2.5">
                    <img src="/logo.jpg" alt="" className="w-8 h-8 rounded-lg object-cover ring-1 ring-black/5" />
                    <span className="qi-nav-brand">QuickInsight</span>
                </div>
                <button
                    onClick={onToggle}
                    className="qi-nav-icon-btn"
                    title="Hide the menu"
                    aria-label="Hide the menu"
                >
                    <X className="w-4 h-4" />
                </button>
            </div>

            {/* The one thing to do first: bring in data */}
            {canAddData && (
                <button
                    type="button"
                    onClick={() => onTabChange(Tab.UPLOAD)}
                    aria-current={activeTab === Tab.UPLOAD ? 'page' : undefined}
                    className={classNames('qi-nav-add', activeTab === Tab.UPLOAD && 'is-active')}
                    title="Upload a file or connect a database"
                >
                    <Upload className="w-4 h-4" aria-hidden />
                    <span>Data Source</span>
                </button>
            )}

            {/* Navigation */}
            <LayoutGroup id={navGroupId}>
            <nav className="flex-1 min-h-0 overflow-y-auto space-y-3 stagger-in" aria-label="Main">
                <div className="space-y-0.5">
                    {filterItems(mainItems).map(renderNavItem)}
                </div>
                <div className="qi-nav-groups">
                    {renderGroup('more', 'More tools', <Zap className="w-3.5 h-3.5" />, moreItems)}
                    {renderGroup('admin', 'Admin', <Crown className="w-3.5 h-3.5" />, adminItems)}
                </div>
            </nav>
            </LayoutGroup>

            {/* You */}
            {currentUser && (
                <div className="qi-nav-me shrink-0 mt-2">
                    <div
                        className="qi-nav-avatar"
                        style={{ backgroundColor: currentUser.avatar || '#c2461f' }}
                        aria-hidden
                    >
                        {initials}
                    </div>
                    <div className="flex-1 min-w-0">
                        <div className="qi-nav-me-name truncate">{currentUser.name}</div>
                        <div className="qi-nav-me-role">
                            {getRoleIcon(currentUser.role)}
                            {isGuest ? 'Guest Contributor' : ROLE_PERMISSIONS[currentUser.role].label}
                        </div>
                    </div>
                    {!isGuest && (
                        <button onClick={() => setShowAccount(true)} className="qi-nav-icon-btn" title="Your account" aria-label="Your account">
                            <Settings className="w-4 h-4" />
                        </button>
                    )}
                    <button onClick={async () => await logout()} className="qi-nav-icon-btn is-danger" title="Sign out" aria-label="Sign out">
                        <LogOut className="w-4 h-4" />
                    </button>
                </div>
            )}
            <button type="button" onClick={() => onTabChange(Tab.LEGAL)} className="qi-nav-legal">
                <Shield className="w-3 h-3" aria-hidden />
                Privacy & Terms
            </button>

            {showAccount && currentUser && (
                <AccountDialog email={currentUser.email}
                    onClose={() => { setShowAccount(false); if (billingReturn) { try { window.history.replaceState({}, '', window.location.pathname); } catch { /* ignore */ } } }}
                    onDeleted={async () => { setShowAccount(false); await forgetDeletedAccount(); }}>
                    {!isGuest && <PlanSection notice={billingNotice} />}
                </AccountDialog>
            )}
        </div>
    );
};
