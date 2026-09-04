export interface TextPostTemplate {
  id: string;
  name: string;
  version: string;
  category: 'minimal' | 'bold' | 'artistic' | 'retro' | 'expressive';
  background: {
    type: 'solid' | 'gradient' | 'pattern';
    value: string;
    overlayOpacity?: number;
  };
  typography: {
    fontFamily: string;
    fontSize: number;
    fontWeight: string;
    color: string;
    textShadow?: string;
    lineHeight?: number;
    alignment: 'left' | 'center' | 'right';
  };
  container: {
    padding: number;
    borderRadius: number;
    border?: string;
    boxShadow?: string;
  };
  accent?: {
    decorations?: string[];
    watermark?: boolean;
  };
}

export class TextTemplateService {
  private templates: Map<string, TextPostTemplate> = new Map();

  constructor() {
    this.registerDefaults();
  }

  private registerDefaults() {
    const defaultTemplates: TextPostTemplate[] = [
      {
        id: 'minimal',
        name: 'Minimal Clean',
        version: '1.0',
        category: 'minimal',
        background: { type: 'solid', value: '#121212' },
        typography: {
          fontFamily: 'Inter, system-ui, sans-serif',
          fontSize: 32,
          fontWeight: '500',
          color: '#F8FAFC',
          alignment: 'center',
          lineHeight: 1.4,
        },
        container: { padding: 40, borderRadius: 20 },
      },
      {
        id: 'bold',
        name: 'Bold Impact',
        version: '1.0',
        category: 'bold',
        background: { type: 'solid', value: '#FFE600' },
        typography: {
          fontFamily: 'Impact, Arial Black, sans-serif',
          fontSize: 44,
          fontWeight: '900',
          color: '#000000',
          alignment: 'center',
          lineHeight: 1.2,
        },
        container: { padding: 36, borderRadius: 16 },
      },
      {
        id: 'gradient',
        name: 'Sunset Gradient',
        version: '1.0',
        category: 'artistic',
        background: { type: 'gradient', value: 'linear-gradient(135deg, #FF512F 0%, #DD2476 100%)' },
        typography: {
          fontFamily: 'Poppins, system-ui, sans-serif',
          fontSize: 36,
          fontWeight: '700',
          color: '#FFFFFF',
          textShadow: '0 4px 12px rgba(0,0,0,0.3)',
          alignment: 'center',
          lineHeight: 1.35,
        },
        container: { padding: 44, borderRadius: 24 },
      },
      {
        id: 'dark',
        name: 'Midnight Velvet',
        version: '1.0',
        category: 'minimal',
        background: { type: 'gradient', value: 'linear-gradient(180deg, #0F172A 0%, #020617 100%)' },
        typography: {
          fontFamily: 'system-ui, sans-serif',
          fontSize: 32,
          fontWeight: '600',
          color: '#E2E8F0',
          alignment: 'left',
          lineHeight: 1.5,
        },
        container: { padding: 48, borderRadius: 24, border: '1px solid #1E293B' },
      },
      {
        id: 'light',
        name: 'Clean Paper',
        version: '1.0',
        category: 'minimal',
        background: { type: 'solid', value: '#FFFFFF' },
        typography: {
          fontFamily: 'Georgia, serif',
          fontSize: 30,
          fontWeight: '400',
          color: '#1E293B',
          alignment: 'left',
          lineHeight: 1.6,
        },
        container: { padding: 40, borderRadius: 16, border: '1px solid #E2E8F0' },
      },
      {
        id: 'quote',
        name: 'Editorial Quote',
        version: '1.0',
        category: 'artistic',
        background: { type: 'gradient', value: 'linear-gradient(135deg, #1E1B4B 0%, #311042 100%)' },
        typography: {
          fontFamily: 'Playfair Display, Georgia, serif',
          fontSize: 38,
          fontWeight: '700',
          color: '#FDE047',
          alignment: 'center',
          lineHeight: 1.4,
          textShadow: '0 2px 8px rgba(0,0,0,0.5)',
        },
        container: { padding: 48, borderRadius: 24 },
        accent: { decorations: ['quote-marks'] },
      },
      {
        id: 'modern',
        name: 'Modern Glass',
        version: '1.0',
        category: 'minimal',
        background: { type: 'gradient', value: 'linear-gradient(135deg, #3B82F6 0%, #8B5CF6 100%)' },
        typography: {
          fontFamily: 'Inter, system-ui, sans-serif',
          fontSize: 34,
          fontWeight: '700',
          color: '#FFFFFF',
          alignment: 'center',
          lineHeight: 1.35,
        },
        container: { padding: 40, borderRadius: 28, border: '1px solid rgba(255,255,255,0.2)' },
      },
      {
        id: 'anime-inspired',
        name: 'Anime Aesthetic',
        version: '1.0',
        category: 'artistic',
        background: { type: 'gradient', value: 'linear-gradient(135deg, #F43F5E 0%, #FB7185 50%, #C084FC 100%)' },
        typography: {
          fontFamily: 'Trebuchet MS, sans-serif',
          fontSize: 36,
          fontWeight: '800',
          color: '#FFFFFF',
          textShadow: '0 4px 16px rgba(192, 38, 211, 0.6)',
          alignment: 'center',
          lineHeight: 1.3,
        },
        container: { padding: 40, borderRadius: 24, border: '2px solid rgba(255,255,255,0.4)' },
        accent: { decorations: ['sparkles', 'halftone'] },
      },
      {
        id: 'comic',
        name: 'Comic Pop',
        version: '1.0',
        category: 'expressive',
        background: { type: 'gradient', value: 'radial-gradient(circle, #38BDF8 20%, #0284C7 80%)' },
        typography: {
          fontFamily: 'Comic Sans MS, Impact, sans-serif',
          fontSize: 40,
          fontWeight: '900',
          color: '#FEF08A',
          textShadow: '3px 3px 0 #000000',
          alignment: 'center',
          lineHeight: 1.25,
        },
        container: { padding: 36, borderRadius: 20, border: '3px solid #000000' },
      },
      {
        id: 'neon',
        name: 'Cyber Neon',
        version: '1.0',
        category: 'expressive',
        background: { type: 'solid', value: '#05050A' },
        typography: {
          fontFamily: 'Courier New, monospace',
          fontSize: 34,
          fontWeight: '700',
          color: '#00F0FF',
          textShadow: '0 0 10px #00F0FF, 0 0 25px #00F0FF',
          alignment: 'center',
          lineHeight: 1.35,
        },
        container: { padding: 44, borderRadius: 20, border: '1px solid #00F0FF' },
      },
      {
        id: 'story',
        name: 'Story Chronicle',
        version: '1.0',
        category: 'artistic',
        background: { type: 'gradient', value: 'linear-gradient(135deg, #1C1917 0%, #292524 100%)' },
        typography: {
          fontFamily: 'Palatino, Georgia, serif',
          fontSize: 28,
          fontWeight: '500',
          color: '#FAFAF9',
          alignment: 'left',
          lineHeight: 1.65,
        },
        container: { padding: 48, borderRadius: 20 },
      },
    ];

    for (const t of defaultTemplates) {
      this.templates.set(t.id, t);
    }
  }

  getTemplates(): TextPostTemplate[] {
    return Array.from(this.templates.values());
  }

  getTemplateById(id: string): TextPostTemplate | undefined {
    return this.templates.get(id);
  }

  resolveTemplate(id?: string | null): TextPostTemplate {
    if (id && this.templates.has(id)) {
      return this.templates.get(id)!;
    }
    return this.templates.get('minimal')!;
  }
}

export const textTemplateService = new TextTemplateService();
