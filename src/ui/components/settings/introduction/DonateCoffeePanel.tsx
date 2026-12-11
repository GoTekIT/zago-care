import React from 'react';
import ipc from '@/lib/ipc';
import { BotIcon, ChartIcon, FolderIcon, GlobeIcon, MailIcon, PhoneIcon, PluginIcon, SmartphoneIcon, WrenchIcon } from '@/components/common/icons';
import { Card, Paragraph, SectionTitle } from './introUi';
import { tr } from '../../../../shared/i18n';
import { trx } from '@/lib/i18n/trx';

export function DonateCoffeePanel() {
  return (
    <div className="space-y-4">
      <div className="flex items-start gap-3">
        <span className="text-3xl leading-none text-primary"><GlobeIcon className="w-8 h-8" /></span>
        <div>
          <h3 className="text-foreground font-bold text-base">{tr('Liên hệ & Hỗ trợ — Go Media Vietnam')}</h3>
          <p className="text-muted-foreground text-xs mt-0.5 leading-relaxed">
            {trx('<0>Zago Care</0> được phát triển và vận hành bởi <1>Go Media Vietnam</1> — nền tảng quản lý bán hàng, chăm sóc khách hàng và tự động hoá đa kênh (Zalo, Facebook Messenger, Telegram) tập trung cho cá nhân và doanh nghiệp.', { 0: <strong className="text-foreground" />, 1: <strong className="text-primary" /> })}
          </p>
        </div>
      </div>

      {/* Services */}
      <Card>
        <SectionTitle>{trx('<0/> Giải pháp phần mềm & Tự động hoá theo yêu cầu', { 0: <FolderIcon className="w-4 h-4 inline" /> })}</SectionTitle>
        <Paragraph>
          {tr('Bên cạnh Zago Care, đội ngũ Go Media Vietnam cung cấp dịch vụ tư vấn triển khai và phát triển phần mềm theo yêu cầu riêng cho doanh nghiệp:')}
        </Paragraph>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 mt-1">
          {[
            { icon: <WrenchIcon className="w-4 h-4" />, title: tr('Phần mềm desktop'), desc: tr('Ứng dụng Electron, React, TypeScript cho Windows & macOS (Intel / Apple Silicon)') },
            { icon: <GlobeIcon className="w-4 h-4" />, title: tr('Web app & API'), desc: tr('Hệ thống quản trị doanh nghiệp, website thương mại và tích hợp API') },
            { icon: <BotIcon className="w-4 h-4" />, title: tr('Tự động hoá & Bot'), desc: tr('Zalo, Facebook Messenger, Telegram workflow automation 24/7') },
            { icon: <ChartIcon className="w-4 h-4" />, title: tr('CRM & ERP'), desc: tr('Hệ thống quản lý khách hàng, nhân viên, chăm sóc và bán hàng đa kênh') },
            { icon: <PluginIcon className="w-4 h-4" />, title: tr('Tích hợp hệ thống'), desc: tr('Kết nối POS, thanh toán, vận chuyển, webhook, n8n và bên thứ ba') },
            { icon: <SmartphoneIcon className="w-4 h-4" />, title: tr('AI & Trợ lý ảo'), desc: tr('Triển khai trợ lý AI tư vấn, phân loại khách và bàn giao nhân viên') },
          ].map((item, i) => (
            <div key={i} className="bg-muted rounded-lg p-2.5 border border-input/30">
              <div className="flex items-center gap-1.5 mb-1">
                <span className="text-sm text-primary">{item.icon}</span>
                <p className="text-[11px] font-semibold text-foreground">{item.title}</p>
              </div>
              <p className="text-[11px] text-muted-foreground leading-relaxed">{item.desc}</p>
            </div>
          ))}
        </div>
      </Card>

      {/* Contact */}
      <Card>
        <SectionTitle>{trx('<0/> Kênh liên hệ chính thức', { 0: <PhoneIcon className="w-4 h-4 inline" /> })}</SectionTitle>
        <div className="space-y-2">
          <div className="flex items-center gap-2.5 bg-muted rounded-lg px-3 py-2.5">
            <span className="text-primary"><GlobeIcon className="w-4 h-4" /></span>
            <div>
              <p className="text-xs text-foreground font-medium">{tr('Trang chủ Go Media Vietnam')}</p>
              <button
                onClick={() => ipc.shell?.openExternal('https://gonetwork.vn')}
                className="text-[11px] text-primary hover:underline transition-colors text-left"
              >
                https://gonetwork.vn
              </button>
            </div>
          </div>
          <div className="flex items-center gap-2.5 bg-muted rounded-lg px-3 py-2.5">
            <span className="text-primary"><GlobeIcon className="w-4 h-4" /></span>
            <div>
              <p className="text-xs text-foreground font-medium">{tr('Trang sản phẩm Zago Care')}</p>
              <button
                onClick={() => ipc.shell?.openExternal('https://zagocare.gonetwork.vn')}
                className="text-[11px] text-primary hover:underline transition-colors text-left"
              >
                https://zagocare.gonetwork.vn
              </button>
            </div>
          </div>
          <div className="flex items-center gap-2.5 bg-muted rounded-lg px-3 py-2.5">
            <span className="text-primary"><PhoneIcon className="w-4 h-4" /></span>
            <div>
              <p className="text-xs text-foreground font-medium">{tr('Hỗ trợ kỹ thuật & Báo lỗi')}</p>
              <button
                onClick={() => ipc.shell?.openExternal('https://gonetwork.vn/lien-he/')}
                className="text-[11px] text-primary hover:underline transition-colors text-left"
              >
                https://gonetwork.vn/lien-he/
              </button>
            </div>
          </div>
          <div className="flex items-center gap-2.5 bg-muted rounded-lg px-3 py-2.5">
            <span className="text-primary"><MailIcon className="w-4 h-4" /></span>
            <div>
              <p className="text-xs text-foreground font-medium">Email</p>
              <button
                onClick={() => ipc.shell?.openExternal('mailto:info@gonetwork.vn')}
                className="text-[11px] text-primary hover:underline transition-colors text-left"
              >
                info@gonetwork.vn
              </button>
            </div>
          </div>
        </div>
      </Card>
    </div>
  );
}
