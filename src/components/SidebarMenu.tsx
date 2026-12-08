'use client';

import React, { useEffect } from 'react';
import Link from 'next/link';
import {
  X,
  Scroll,
  BookOpen,
  Globe,
  Settings,
  RefreshCw,
  HardDrive,
  Plus,
  BarChart3,
  User,
  LogOut,
  LogIn,
  UserPlus,
  ShieldCheck,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { isAdmin } from '../lib/admin';
import packageJson from '../../package.json';

interface SidebarMenuProps {
  isOpen: boolean;
  onClose: () => void;
  onOpenSettings: () => void;
  onOpenSyncSettings: () => void;
  onOpenBackup: () => void;
  onOpenProfile: () => void;
  onAddBook: () => void;
  activeTab?: 'personal' | 'public';
  onTabChange?: (tab: 'personal' | 'public') => void;
  personalCount?: number;
  publicCount?: number;
}

export function SidebarMenu({
  isOpen,
  onClose,
  onOpenSettings,
  onOpenSyncSettings,
  onOpenBackup,
  onOpenProfile,
  onAddBook,
  activeTab = 'personal',
  onTabChange,
  personalCount,
  publicCount,
}: SidebarMenuProps) {
  const { user, openAuthModal, logout } = useAuth();
  const userIsAdmin = isAdmin(user?.email);

  // Close on Escape key press
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isOpen) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  // Prevent background scrolling when open
  useEffect(() => {
    if (isOpen) {
      document.body.style.overflow = 'hidden';
    } else {
      document.body.style.overflow = '';
    }
    return () => {
      document.body.style.overflow = '';
    };
  }, [isOpen]);

  return (
    <>
      {/* Backdrop overlay */}
      <div
        onClick={onClose}
        className={`fixed inset-0 z-50 bg-black/60 backdrop-blur-sm transition-opacity duration-300 ${
          isOpen ? 'opacity-100' : 'opacity-0 pointer-events-none'
        }`}
        aria-hidden="true"
      />

      {/* Slide-out Sidebar Drawer */}
      <aside
        className={`fixed top-0 left-0 bottom-0 z-50 w-72 sm:w-80 shadow-2xl transition-transform duration-300 ease-in-out flex flex-col border-r ${
          isOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
        style={{
          backgroundColor: 'var(--sb-bg, #000000)',
          color: 'var(--sb-text, #ffffff)',
          borderColor: 'rgba(128, 128, 128, 0.2)',
        }}
        aria-label="Sidebar Navigation Menu"
      >
        {/* Sidebar Header */}
        <div className="flex items-center justify-between p-4 border-b border-black/10 dark:border-white/10 shrink-0">
          <Link
            href="/"
            onClick={onClose}
            className="flex items-center gap-2.5 group"
          >
            <div className="w-8 h-8 rounded-xl flex items-center justify-center shadow-sm border border-black/10 dark:border-white/10 text-blue-600 dark:text-blue-400 group-hover:scale-105 transition">
              <Scroll className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-base font-bold font-serif leading-tight">Scrollbound</h2>
              <p className="text-[10px] opacity-60 font-sans">Personal Novel Reader</p>
            </div>
          </Link>

          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-gray-400 hover:text-gray-600 dark:hover:text-gray-200 hover:bg-black/5 dark:hover:bg-white/5 transition"
            aria-label="Close menu"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto p-3 space-y-4">
          {/* User Account / Profile Card */}
          <div className="p-3 rounded-2xl bg-black/5 dark:bg-white/5 border border-black/10 dark:border-white/10">
            {user ? (
              <div className="space-y-3">
                <div className="flex items-center gap-2.5">
                  {user.image ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={user.image}
                      alt={user.name || user.email}
                      className="w-9 h-9 rounded-full object-cover border border-black/10 dark:border-white/10 shrink-0"
                      referrerPolicy="no-referrer"
                    />
                  ) : (
                    <div className="w-9 h-9 rounded-full bg-blue-500/20 text-blue-600 dark:text-blue-400 font-bold flex items-center justify-center text-xs shrink-0">
                      {(user.name || user.email)[0].toUpperCase()}
                    </div>
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-bold truncate">
                      {user.name || user.email.split('@')[0]}
                    </div>
                    <div className="text-[10px] opacity-60 truncate">{user.email}</div>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-1.5 pt-1 border-t border-black/5 dark:border-white/5 text-xs">
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenProfile();
                    }}
                    className="py-1.5 px-2 rounded-lg border border-black/10 dark:border-white/10 hover:bg-black/5 dark:hover:bg-white/5 font-medium flex items-center justify-center gap-1.5 transition text-[11px]"
                  >
                    <User className="w-3.5 h-3.5 text-blue-500" />
                    <span>Profile</span>
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      onClose();
                      await logout();
                    }}
                    className="py-1.5 px-2 rounded-lg border border-black/10 dark:border-white/10 hover:bg-red-500/10 hover:text-red-500 font-medium flex items-center justify-center gap-1.5 transition text-[11px]"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    <span>Sign Out</span>
                  </button>
                </div>
              </div>
            ) : (
              <div className="space-y-2.5 text-center py-1">
                <p className="text-xs opacity-75 leading-relaxed">
                  Sign in to sync novels, reading progress, and custom themes across devices.
                </p>
                <div className="grid grid-cols-2 gap-2 text-xs">
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      openAuthModal('login');
                    }}
                    className="py-1.5 px-2 rounded-xl border border-black/15 dark:border-white/15 hover:bg-black/5 dark:hover:bg-white/5 font-semibold flex items-center justify-center gap-1.5 transition"
                  >
                    <LogIn className="w-3.5 h-3.5" />
                    <span>Sign In</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      openAuthModal('register');
                    }}
                    className="py-1.5 px-2 rounded-xl text-white font-semibold flex items-center justify-center gap-1.5 transition shadow"
                    style={{ backgroundColor: 'var(--sb-accent, #2563eb)' }}
                  >
                    <UserPlus className="w-3.5 h-3.5" />
                    <span>Sign Up</span>
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Navigation Section */}
          <div>
            <div className="text-[10px] font-bold uppercase tracking-wider opacity-50 px-2 mb-1.5">
              Library Views
            </div>
            <div className="space-y-1 text-xs font-medium">
              <button
                type="button"
                onClick={() => {
                  onTabChange?.('personal');
                  onClose();
                }}
                className={`w-full flex items-center justify-between p-2.5 rounded-xl transition ${
                  activeTab === 'personal'
                    ? 'bg-blue-600 text-white font-semibold shadow-sm'
                    : 'hover:bg-black/5 dark:hover:bg-white/5 opacity-80 hover:opacity-100'
                }`}
              >
                <div className="flex items-center gap-2.5">
                  <BookOpen className="w-4 h-4" />
                  <span>My Library</span>
                </div>
                {personalCount !== undefined && (
                  <span
                    className={`px-2 py-0.5 rounded-full text-[10px] ${
                      activeTab === 'personal'
                        ? 'bg-white/20 text-white'
                        : 'bg-black/10 dark:bg-white/10'
                    }`}
                  >
                    {personalCount}
                  </span>
                )}
              </button>

              <button
                type="button"
                onClick={() => {
                  onTabChange?.('public');
                  onClose();
                }}
                className={`w-full flex items-center justify-between p-2.5 rounded-xl transition ${
                  activeTab === 'public'
                    ? 'bg-blue-600 text-white font-semibold shadow-sm'
                    : 'hover:bg-black/5 dark:hover:bg-white/5 opacity-80 hover:opacity-100'
                }`}
              >
                <div className="flex items-center gap-2.5">
                  <Globe className="w-4 h-4" />
                  <span>Public Library</span>
                </div>
                {publicCount !== undefined && (
                  <span
                    className={`px-2 py-0.5 rounded-full text-[10px] ${
                      activeTab === 'public'
                        ? 'bg-white/20 text-white'
                        : 'bg-black/10 dark:bg-white/10'
                    }`}
                  >
                    {publicCount}
                  </span>
                )}
              </button>

              {/* Admin Dashboard Navigation (Visible only to shashankpulluri1@gmail.com) */}
              {userIsAdmin && (
                <Link
                  href="/admin"
                  onClick={onClose}
                  className="w-full flex items-center justify-between p-2.5 rounded-xl border border-purple-500/20 bg-purple-500/10 text-purple-600 dark:text-purple-400 hover:bg-purple-500/20 transition font-semibold"
                >
                  <div className="flex items-center gap-2.5">
                    <BarChart3 className="w-4 h-4" />
                    <span>Admin Analytics</span>
                  </div>
                  <ShieldCheck className="w-3.5 h-3.5" />
                </Link>
              )}
            </div>
          </div>

          {/* Tools & Preferences Section */}
          <div>
            <div className="text-[10px] font-bold uppercase tracking-wider opacity-50 px-2 mb-1.5">
              Tools & Settings
            </div>
            <div className="space-y-1 text-xs font-medium">
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenSettings();
                }}
                className="w-full flex items-center gap-2.5 p-2.5 rounded-xl hover:bg-black/5 dark:hover:bg-white/5 transition opacity-80 hover:opacity-100 text-left"
              >
                <Settings className="w-4 h-4 text-blue-500" />
                <span>Appearance & Themes</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenSyncSettings();
                }}
                className="w-full flex items-center gap-2.5 p-2.5 rounded-xl hover:bg-black/5 dark:hover:bg-white/5 transition opacity-80 hover:opacity-100 text-left"
              >
                <RefreshCw className="w-4 h-4 text-sky-500" />
                <span>Cloud & Local Sync</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenBackup();
                }}
                className="w-full flex items-center gap-2.5 p-2.5 rounded-xl hover:bg-black/5 dark:hover:bg-white/5 transition opacity-80 hover:opacity-100 text-left"
              >
                <HardDrive className="w-4 h-4 text-emerald-500" />
                <span>Database Backup & Export</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  onClose();
                  onAddBook();
                }}
                className="w-full flex items-center gap-2.5 p-2.5 rounded-xl hover:bg-black/5 dark:hover:bg-white/5 transition opacity-80 hover:opacity-100 text-left"
              >
                <Plus className="w-4 h-4 text-purple-500" />
                <span>Add New Novel</span>
              </button>
            </div>
          </div>
        </div>

        {/* Sidebar Footer */}
        <div className="p-3 border-t border-black/10 dark:border-white/10 shrink-0 text-center text-[10px] opacity-50">
          Scrollbound Novel Reader • v{packageJson.version}
        </div>
      </aside>
    </>
  );
}
