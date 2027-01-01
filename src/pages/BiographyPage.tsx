import React, { useState } from 'react';
import {
  ArrowRight,
  Building2,
  Download,
  FileText,
  Loader2,
  Mail,
  MapPin,
  Award,
  BookOpen,
  CheckCircle,
  Landmark,
  Shield,
  Users,
  GraduationCap,
  Scale,
  Sparkles,
  Droplet,
  HeartHandshake,
} from 'lucide-react';
import { Language, Translations } from '../utils/i18n';
import heroBackdropImg from '../assets/images/biography_hero_backdrop_1798783881159.jpg';
import constituencyLandscapeImg from '../assets/images/biography_constituency_landscape_1798783881333.jpg';
import { OfficialCrest } from '../components/OfficialCrest';
import {
  SHAGARI_OFFICIAL_WARDS,
  YABO_OFFICIAL_WARDS,
} from '../../shared/constituency';
import {
  generateRepresentativeBioPdf,
  triggerPdfDownload,
} from '../utils/clientPdfGenerator';

interface Props {
  setCurrentTab: (tab: string) => void;
  currentLang: Language;
  translations: Translations;
  projectsCount?: number;
  billsCount?: number;
}

type BioSectionKey =
  | 'all'
  | 'profile'
  | 'education'
  | 'heritage'
  | 'legislative'
  | 'stewardship'
  | 'mandate'
  | 'contact';

export const BiographyPage: React.FC<Props> = ({
  setCurrentTab,
  currentLang,
  projectsCount,
  billsCount,
}) => {
  const [activeSection, setActiveSection] = useState<BioSectionKey>('all');
  const [downloadingPdf, setDownloadingPdf] = useState(false);

  const isRTL = currentLang === 'ar';
  const isHA = currentLang === 'ha';

  const navigateTo = (tab: string) => {
    setCurrentTab(tab);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleDownloadBioPdf = async () => {
    setDownloadingPdf(true);
    try {
      const pdfBytes = await generateRepresentativeBioPdf({
        generatedDate: new Date().toLocaleDateString('en-GB', {
          day: '2-digit',
          month: 'short',
          year: 'numeric',
        }),
        projectsCount,
        billsCount,
        crestSrc: '/official_logo.png',
        portraitSrc: '/portrait_danmaje_yabo_1792063283391.jpg',
      });
      triggerPdfDownload(
        pdfBytes,
        'Hon_Umar_Yusuf_Danmajen_Yabo_Official_Biography.pdf'
      );
    } finally {
      setDownloadingPdf(false);
    }
  };

  const facts: Array<{ label: string; value: string; mono?: boolean }> = [
    {
      label: isHA ? 'Cikakken Suna da Lakabi' : isRTL ? 'الاسم الكامل واللقب الرسمي' : 'Full Name & Title',
      value: isRTL
        ? 'سعادة النائب عمر يوسف يابو (دانماجن يابو)'
        : 'Hon. Umar Yusuf Yabo (Danmajen Yabo)',
    },
    {
      label: isHA ? 'Kujerar Majalisa' : isRTL ? 'المنصب النيابي' : 'Parliamentary Office',
      value: isHA
        ? 'Dan Majalisar Wakilai ta Tarayya'
        : isRTL
        ? 'عضو مجلس النواب، الجمعية الوطنية لنيجيريا'
        : 'Member, House of Representatives of Nigeria',
    },
    {
      label: isHA ? 'Mazaba ta Tarayya' : isRTL ? 'الدائرة الفيدرالية' : 'Federal Constituency',
      value: isHA
        ? 'Yabo / Shagari (Jihar Sakkwato)'
        : isRTL
        ? 'دائرة يابو وشاغاري الفيدرالية (ولاية سوكوتو)'
        : 'Yabo / Shagari Federal Constituency, Sokoto State',
    },
    {
      label: isHA ? 'Jam’iyyar Siyasa' : isRTL ? 'الحزب السياسي' : 'Political Affiliation',
      value: isHA
        ? 'Jam’iyyar ADC (African Democratic Congress)'
        : isRTL
        ? 'المؤتمر الديمقراطي الأفريقي (ADC)'
        : 'African Democratic Congress (ADC)',
    },
    {
      label: isHA ? 'Sarautar Gargajiya' : isRTL ? 'اللقب التقليدي الرفيع' : 'Traditional Title',
      value: isHA
        ? 'Danmajen Yabo (Masarautar Yabo)'
        : isRTL
        ? 'دانماجن يابو (إمارة يابو، سلطنة سوكوتو)'
        : 'Danmajen Yabo (Conferred by Yabo Emirate Council)',
    },
    {
      label: isHA ? 'Gundumomi' : isRTL ? 'الدوائر الانتخابية' : 'Constituency Scope',
      value: isHA
        ? 'Gundumomi 20 na INEC (Yabo 10 · Shagari 10)'
        : isRTL
        ? '20 دائرة محلية معتمدة (10 يابو · 10 شاغاري)'
        : '20 Official INEC Wards (10 Yabo · 10 Shagari)',
      mono: true,
    },
    {
      label: isHA ? 'Dakin Majalisa' : isRTL ? 'الدورة البرلمانية' : 'Legislative Assembly',
      value: isHA
        ? 'Majalisar Tarayya ta 10 (2023 – 2027)'
        : isRTL
        ? 'الجمعية الوطنية العاشرة (2023 – 2027)'
        : '10th National Assembly (2023 – 2027)',
      mono: true,
    },
    {
      label: isHA ? 'Yanki & Jiha' : isRTL ? 'المنطقة الجغرافية' : 'Geopolitical Region',
      value: isHA
        ? 'Jihar Sakkwato, Arewa maso Yamma'
        : isRTL
        ? 'ولاية سوكوتو، شمال غرب نيجيريا'
        : 'Sokoto State, North-West Geopolitical Zone',
    },
  ];

  const chapters: Array<{ id: BioSectionKey; code: string; label: string }> = [
    {
      id: 'all',
      code: '00',
      label: isHA ? 'Duk Babi' : isRTL ? 'السيرة الكاملة' : 'All Chapters',
    },
    {
      id: 'profile',
      code: '01',
      label: isHA ? 'Tarihi & Asali' : isRTL ? 'النشأة والتراث' : 'Profile & Roots',
    },
    {
      id: 'education',
      code: '02',
      label: isHA ? 'Ilimi & Kwarewa' : isRTL ? 'التعليم والتأهيل' : 'Academic Credentials',
    },
    {
      id: 'heritage',
      code: '03',
      label: isHA ? 'Sarauta & Al’umma' : isRTL ? 'اللقب والعمل الخيري' : 'Chieftaincy & Service',
    },
    {
      id: 'legislative',
      code: '04',
      label: isHA ? 'Aikin Majalisa' : isRTL ? 'السجل التشريعي' : 'Legislative Docket',
    },
    {
      id: 'stewardship',
      code: '05',
      label: isHA ? 'Ayyuka a Gundumomi 20' : isRTL ? 'إنجازات الدوائر الـ20' : '20-Ward Stewardship',
    },
    {
      id: 'mandate',
      code: '06',
      label: isHA ? 'Turakun Manufa' : isRTL ? 'الركائز الإستراتيجية' : 'Strategic Mandate',
    },
    {
      id: 'contact',
      code: '07',
      label: isHA ? 'Ofisoshi' : isRTL ? 'مكاتب الاتصال' : 'Constituency Desks',
    },
  ];

  const educationRecords = [
    {
      degree: isHA ? 'Ilimin Firamare & Sakandare' : isRTL ? 'التعليم الأساسي والثانوي' : 'Primary & Secondary Foundations',
      institution: isHA
        ? 'Makarantun Firamare da Sakandare na Jihar Sakkwato'
        : isRTL
        ? 'المدارس الابتدائية والثانوية الرسمية، ولاية سوكوتو'
        : 'Community Primary & Secondary Schools, Sokoto State',
      period: 'Early Formation',
      description: isHA
        ? 'Tushen ilimin zamani da tarbiyyar addini a garin Yabo da Jihar Sakkwato, wanda ya gina da’a, son al’umma, da rikon amana tun a yarinta.'
        : isRTL
        ? 'تأسيس أكاديمي وتربوي متين في يابو وسوكوتو غرس قيم النزاهة والانضباط وروح المبادرة الاجتماعية في سن مبكرة.'
        : 'Foundational academic and civic schooling in Yabo and Sokoto State, establishing early scholastic discipline, communal solidarity, and personal integrity.',
    },
    {
      degree: isHA ? 'Ilimin Jami’a da Gudanarwa' : isRTL ? 'الدراسات الجامعية في الإدارة العامة' : 'Tertiary Education in Public Administration',
      institution: isHA
        ? 'Kwarewa a fannin Tsarin Gudanar da Mulki da Manufofin Jama’a'
        : isRTL
        ? 'تخصص الإدارة العامة وتطوير السياسات التنموية'
        : 'Public Administration & Institutional Policy Studies',
      period: 'Undergraduate & Professional',
      description: isHA
        ? 'Karatun gudanar da mulki, sarrafa albarkatun jama’a, tsara kasafin kudi, da dabarun magance talauci a yankunan karkara.'
        : isRTL
        ? 'دراسات معمقة في آليات الحوكمة وإدارة الموارد العامة وصياغة السياسات الاقتصادية والاجتماعية الموجهة لتنمية الريف.'
        : 'Rigorous tertiary education focused on institutional governance, public finance principles, administrative law, and grassroots poverty alleviation frameworks.',
    },
    {
      degree: isHA ? 'Horon Majalisar Dokoki da Tsara Dokoki' : isRTL ? 'التدريب التشريعي والرقابة البرلمانية' : 'Legislative Drafting & Oversight Masterclasses',
      institution: isHA
        ? 'Cibiyar Nazarin Majalisa da Dimokuradiyya ta Kasa (NILDS), Abuja'
        : isRTL
        ? 'المعهد الوطني للدراسات التشريعية والديمقراطية (NILDS)، أبوجا'
        : 'National Institute for Legislative & Democratic Studies (NILDS), Abuja',
      period: '10th Assembly Executive Training',
      description: isHA
        ? 'Horon koli kan tsara kudirorin dokoki, binciken kasafin kudin tarayya, bin diddigin ayyukan ma’aikatun gwamnati, da kare moriyar jama’ar mazaba.'
        : isRTL
        ? 'برامج قيادية تنفيذية في صياغة مشاريع القوانين والرقابة المالية ومتابعة تنفيذ المشاريع الفيدرالية في المناطق الريفية.'
        : 'Advanced executive certifications in statutory drafting, committee oversight mechanisms, constituency casework systems, and public expenditure monitoring.',
    },
  ];

  const committeesList = [
    {
      num: '01',
      name: isHA ? 'Kwamitin Kwalejoji da Cibiyoyin Binciken Noma' : isRTL ? 'لجنة الكليات والمعاهد الزراعية ومراكز البحوث' : 'Agricultural Colleges, Institutions & Research',
      role: isHA ? 'Mamba' : isRTL ? 'عضو' : 'Active Member',
      impact: isHA
        ? 'Bunkasa ilimin aikin gona na zamani da daukar nauyin kafa Kwalejin Fasahar Noma a garin Yabo.'
        : isRTL
        ? 'رعاية مشروع إنشاء كلية التكنولوجيا الزراعية في يابو وتطوير البحوث الزراعية الموجهة للشمال الغربي.'
        : 'Championing agritech education, mechanized farming research, and sponsoring the Federal College of Agricultural Technology, Yabo (Establishment) Bill.',
    },
    {
      num: '02',
      name: isHA ? 'Kwamitin Albarkatun Ruwa' : isRTL ? 'لجنة الموارد المائية ومشاريع الري' : 'Water Resources & Irrigation Infrastructure',
      role: isHA ? 'Mamba' : isRTL ? 'عضو' : 'Active Member',
      impact: isHA
        ? 'Kula da tsarin samar da rijiyoyin burtsatse masu amfani da hasken rana da magance fari a fadin Yabo da Shagari.'
        : isRTL
        ? 'الإشراف على تمويل وتوزيع آبار المياه بالطاقة الشمسية وشبكات الري الموسمي للمزارعين.'
        : 'Overseeing federal water reticulation, solar motorized borehole deployments, and dry-season irrigation dams across the Sokoto-Rima Basin.',
    },
    {
      num: '03',
      name: isHA ? 'Kwamitin Ilimin Firamare da Ayyuka' : isRTL ? 'لجنة التعليم الأساسي والخدمات المدرسية' : 'Basic Education & Universal Schooling Services',
      role: isHA ? 'Mamba' : isRTL ? 'عضو' : 'Active Member',
      impact: isHA
        ? 'Gyaran azuzuwa, samar da kayan koyo, da inganta makarantun karkara a dukkan gundumomi 20.'
        : isRTL
        ? 'تأهيل الفصول الدراسية وتوفير المقاعد والكتب المدرسية ودعم تعليم الفتيات والشباب.'
        : 'Driving primary school rehabilitation, instructional materials distribution, and equitable school enrollment across all 20 wards.',
    },
    {
      num: '04',
      name: isHA ? 'Kwamitin Asusun Kula da Muhalli' : isRTL ? 'لجنة صندوق البيئة ومكافحة التعرية' : 'Ecological Fund & Anti-Erosion Mitigation',
      role: isHA ? 'Mamba' : isRTL ? 'عضو' : 'Active Member',
      impact: isHA
        ? 'Tabbatar da kudaden tallafi domin shawo kan zaizayar kasa da ambaliyar ruwa a kauyukan Yabo da Shagari.'
        : isRTL
        ? 'توجيه التدخلات الفيدرالية العاجلة لمعالجة التعرية وحماية المزارع والقرى المهددة بالفيضانات.'
        : 'Securing federal ecological emergency funds to arrest expanding gully erosion corridors threatening farmlands and residential villages.',
    },
    {
      num: '05',
      name: isHA ? 'Kwamitin Bunkasa Yankunan Karkara' : isRTL ? 'لجنة تنمية المناطق الريفية والبنية التحتية' : 'Rural Development & Feeder Corridors',
      role: isHA ? 'Mamba' : isRTL ? 'عضو' : 'Active Member',
      impact: isHA
        ? 'Bude hanyoyin karkara, sauwaka kai amfanin gona zuwa kasuwanni, da hasken wutar lantarki a kauyuka.'
        : isRTL
        ? 'تمهيد الطرق الريفية الرابطة وتسهيل نقل المحاصيل ودعم الإنارة الشمسية في التجمعات السكانية.'
        : 'Facilitating rural electrification, farm-to-market feeder road grading, and modern solar streetlighting in market towns.',
    },
    {
      num: '06',
      name: isHA ? 'Kwamitin Rage Radadin Talauci' : isRTL ? 'لجنة مكافحة الفقر وتمكين الفئات الهشة' : 'Poverty Alleviation & Social Investments',
      role: isHA ? 'Mamba' : isRTL ? 'عضو' : 'Active Member',
      impact: isHA
        ? 'Raba tallafin jari ga mata, kayan aiki ga matasa, da tallafawa masu karamin karfi a gundumomi 20.'
        : isRTL
        ? 'برامج التمويل الأصغر للأسر المنتجة وتقديم حزم الإنتاج للشباب لتمكينهم من الاستقلال المالي.'
        : 'Deploying direct micro-credit capital, artisans starter toolkits, and cooperative grants targeting youth, widows, and rural farmers.',
    },
  ];

  const motionsAndBills = [
    {
      code: 'HB. 742',
      type: isHA ? 'Kudirin Doka' : isRTL ? 'مشروع قانون فيدرالي' : 'Federal Bill',
      title: isHA
        ? 'Kudirin Kafa Kwalejin Fasahar Noma ta Tarayya a Garin Yabo (Establishment Bill)'
        : isRTL
        ? 'مشروع قانون إنشاء كلية التكنولوجيا الزراعية الفيدرالية في يابو، ولاية سوكوتو'
        : 'Federal College of Agricultural Technology, Yabo, Sokoto State (Establishment) Bill',
      status: isHA ? 'Yana Kan Mataki a Majalisa' : isRTL ? 'قيد القراءة والدراسة باللجان' : 'Gazetted & Progressing in Green Chamber',
    },
    {
      code: 'HR. MOT/048',
      type: isHA ? 'Kudirin Matsaya' : isRTL ? 'ملتمس برلماني عاجل' : 'Urgent Parliamentary Motion',
      title: isHA
        ? 'Kudirin Kira ga Gwamnatin Tarayya kan Ambaliyar Ruwa da Zaizayar Kasa a Mazabar Yabo/Shagari'
        : isRTL
        ? 'ملتمس التدخل الفيدرالي العاجل لمواجهة التعرية وتدهور الأراضي الزراعية في يابو وشاغاري'
        : 'Urgent Ecological Motion on Severe Gully Erosion & Farmland Inundation in Yabo and Shagari Communities',
      status: isHA ? 'Majalisa Ta Amince da Shi' : isRTL ? 'تم اعتماده وتوجيهه للوزارات المعنية' : 'Adopted Unanimously with Resolutions Forwarded',
    },
    {
      code: 'HR. MOT/112',
      type: isHA ? 'Kudirin Matsaya' : isRTL ? 'ملتمس برلماني عاجل' : 'Urgent Parliamentary Motion',
      title: isHA
        ? 'Kudirin Gyara Babbar Hanyar Lambara–Jaredi–Yabo–Shagari ta Tarayya'
        : isRTL
        ? 'ملتمس إعادة تأهيل وصيانة الطريق الفيدرالي الاستراتيجي لمبارا – جاريدي – يابو – شاغاري'
        : 'Motion on the Urgent Need for Full Rehabilitation of the Lambara–Jaredi–Yabo–Shagari Federal Road Corridor',
      status: isHA ? 'An Mikawa Ma’aikatar Ayyuka' : isRTL ? 'مُحال إلى وزارة الأشغال والإسكان' : 'Referred to Federal Ministry of Works for Immediate Allocation',
    },
  ];

  const pillars = [
    {
      roman: 'I',
      title: isHA ? 'Bunkasa Noma & Abinci' : isRTL ? 'الأمن الغذائي والنهضة الزراعية' : 'Agrarian Renaissance & Food Security',
      summary: isHA
        ? 'Kayan noman rani kyauta, tallafin taki, da kafa cibiyar fasahar noma ta zamani.'
        : isRTL
        ? 'توزيع المضخات الشمسية والمدخلات الزراعية ودعم مزارعي الري الموسمي في حوض سوكوتو.'
        : 'Equipping smallholder farmers with solar pumps, fertilizer subsidies, hybrid drought-resistant seedlings, and legislative backing for agro-industrial research.',
      icon: Droplet,
    },
    {
      roman: 'II',
      title: isHA ? 'Ruwan Sha mai Tsafta' : isRTL ? 'الأمن المائي المستدام' : 'Clean Water Sustainability',
      summary: isHA
        ? 'Samar da rijiyoyin burtsatse masu amfani da hasken rana a dukkan gundumomi 20 ba tare da barin kowa a baya ba.'
        : isRTL
        ? 'تنفيذ مئات شبكات المياه بالطاقة الشمسية لإنهاء شح المياه النظيفة في القرى النائية.'
        : 'Commissioning over 260+ high-capacity solar boreholes, overhead storage reservoirs, and community tap reticulations across all 20 wards.',
      icon: Scale,
    },
    {
      roman: 'III',
      title: isHA ? 'Farfado da Ilimi & Fasahar Matasa' : isRTL ? 'التعليم الحديث والابتكار المهني' : 'Educational Revitalization & Youth Skills',
      summary: isHA
        ? 'Gyaran dakunan gwaje-gwajen kimiyya a makarantun sakandare, tebura, da kuma daukar nauyin jarabawa.'
        : isRTL
        ? 'إعادة تأهيل مختبرات العلوم وتوفير التجهيزات ودعم الرسوم الدراسية وبرامج التدريب التقني.'
        : 'Renovating secondary science labs, funding WAEC/NECO registrations, and organizing digital ICT and renewable energy apprenticeships.',
      icon: GraduationCap,
    },
    {
      roman: 'IV',
      title: isHA ? 'Kiwon Lafiyar Karkara' : isRTL ? 'الرعاية الصحية الأولية في الريف' : 'Accessible Rural Primary Healthcare',
      summary: isHA
        ? 'Kayan aikin asibitoci, magunguna, da tallafin kula da mata masu juna biyu da yara a karkara.'
        : isRTL
        ? 'تأمين الأدوية الأساسية ومستلزمات الولادة ورعاية الأم والطفل في المراكز الصحية الريفية.'
        : 'Supplying emergency medicines, ultrasound diagnostics, and maternity welfare packages to frontline ward dispensaries and health outposts.',
      icon: HeartHandshake,
    },
    {
      roman: 'V',
      title: isHA ? 'Gaskiya & Bude Kofar Tuntuba' : isRTL ? 'الشفافية والمساءلة وسياسة الباب المفتوح' : 'Open-Door Governance & Direct Accountability',
      summary: isHA
        ? 'Ofisoshin tuntuba masu aiki a Yabo, Shagari, da Abuja, tare da bin diddigin ayyukan al’umma a bayyane.'
        : isRTL
        ? 'مكاتب اتصال ميدانية مفتوحة واستقبال مباشر لمطالب المواطنين وتوثيق دوري لجميع التدخلات.'
        : 'Operating fully responsive liaison secretariats with verified digital trackers, town hall assemblies, and prompt resolution of citizen petitions.',
      icon: Shield,
    },
  ];

  const showSection = (key: BioSectionKey) =>
    activeSection === 'all' || activeSection === key;

  return (
    <div
      className={`animate-fadeIn bg-[#FAF8F3] text-stone-900 ${isRTL ? 'rtl text-right' : ''}`}
      dir={isRTL ? 'rtl' : 'ltr'}
    >
      {/* =====================================================================
          1. STATELY EDITORIAL MASTHEAD HERO
          Pure deep emerald-green architectural atmosphere
      ===================================================================== */}
      <section className="relative overflow-hidden bg-[#061B14] text-white border-b border-emerald-700/50">
        {/* Generated Stately Assembly Chamber Backdrop */}
        <div className="absolute inset-0 z-0">
          <img
            src={heroBackdropImg}
            alt="National Assembly Chamber Architecture"
            className="w-full h-full object-cover object-center opacity-20 grayscale mix-blend-luminosity scale-105"
          />
          <div className="absolute inset-0 bg-gradient-to-r from-[#061B14] via-[#0A3023]/95 to-[#061B14]/95" />
          <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_top_right,rgba(16,185,129,0.12),transparent_50%),radial-gradient(circle_at_bottom_left,rgba(16,185,129,0.08),transparent_45%)]" />
        </div>

        <div className="relative z-10 max-w-6xl mx-auto px-5 sm:px-8 lg:px-10 py-12 sm:py-16 lg:py-20">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-14 items-center">
            {/* Left Editorial Column */}
            <div className="lg:col-span-7 space-y-6">
              {/* Sovereign Crest & Institutional Subtitle */}
              <div className="flex items-center gap-3.5">
                <OfficialCrest size="sm" />
                <div className="space-y-0.5">
                  <div className="flex items-center gap-2">
                    <span className="w-2 h-2 rounded-full bg-[#D4AF37]" />
                    <p className="text-[11px] font-['JetBrains_Mono'] uppercase tracking-[0.2em] text-[#D4AF37]">
                      {isHA
                        ? 'Tarihin Rayuwa na Hukumomi · Majalisa ta 10'
                        : isRTL
                        ? 'السيرة الرسمية المعتمدة · الجمعية الوطنية العاشرة'
                        : 'Official Biography · 10th National Assembly'}
                    </p>
                  </div>
                  <p className="text-xs sm:text-sm text-white font-semibold">
                    {isHA
                      ? 'Majalisar Wakilai ta Tarayya · Jamhuriyar Tarayyar Najeriya'
                      : isRTL
                      ? 'مجلس النواب · جمهورية نيجيريا الاتحادية'
                      : 'House of Representatives · Federal Republic of Nigeria'}
                  </p>
                </div>
              </div>

              {/* Dignified Typography Block */}
              <div className="pt-2 space-y-2 border-t border-white/20">
                <h1 className="font-serif text-4xl sm:text-5xl lg:text-[3.75rem] font-bold tracking-tight text-white leading-[1.05] [text-wrap:balance]">
                  Hon. Umar Yusuf
                </h1>
                <p className="font-serif italic text-2xl sm:text-3xl lg:text-4xl text-[#D4AF37] leading-tight font-semibold">
                  {isRTL ? 'دانماجن يابو' : 'Danmajen Yabo'}
                </p>
              </div>

              {/* Constituency Scope Indicator */}
              <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-lg bg-black/40 border border-[#D4AF37]/70 text-xs sm:text-sm font-['JetBrains_Mono'] text-white font-bold shadow-sm">
                <MapPin className="w-3.5 h-3.5 text-[#D4AF37] shrink-0" />
                <span>
                  {isHA
                    ? 'Mazabar Yabo da Shagari · Jihar Sakkwato · Gundumomi 20'
                    : isRTL
                    ? 'دائرة يابو وشاغاري الفيدرالية · ولاية سوكوتو · 20 دائرة محلية'
                    : 'Yabo / Shagari Federal Constituency · Sokoto State · 20 Official Wards'}
                </span>
              </div>

              {/* Authoritative Narrative Lead */}
              <p className="text-[15px] sm:text-base text-stone-100 leading-[1.8] max-w-[62ch] font-medium">
                {isHA
                  ? 'Kusurwar jagoranci mai cike da gaskiya, tawali’u, da sadaukarwa ga bukatun al’umma. Hon. Umar Yusuf (Danmajen Yabo) yana wakiltar al’ummar Yabo da Shagari a Majalisar Wakilai ta Najeriya tare da mayar da hankali kan bunkasa aikin gona, samar da ruwan sha, farfado da ilimin karkara, kiwon lafiya, da rikon amana a kowace gunduma.'
                  : isRTL
                  ? 'برلماني اتحادي وقائد مجتمعي يحظى بثقة واسعة وتقدير رفيع. يجسّد في تمثيله لدائرة يابو وشاغاري مبادئ القيادة الأخلاقية والباب المفتوح، مع التزام ثابت بتطوير الزراعة والمياه النقية والتعليم المدرسي والرعاية الصحية الأولية في كافة الدوائر العشرين.'
                  : 'A distinguished federal parliamentarian and revered community custodian whose public stewardship is anchored in integrity, quiet humility, and participatory representation. Serving Nigeria’s 10th National Assembly, he champions rural water independence, agricultural transformation, school revitalization, and transparent governance across all 20 wards of Yabo and Shagari.'}
              </p>

              {/* Action Buttons */}
              <div className="flex flex-wrap items-center gap-3.5 pt-3">
                <button
                  type="button"
                  onClick={handleDownloadBioPdf}
                  disabled={downloadingPdf}
                  className="group bg-gradient-to-r from-[#D4AF37] via-[#E2C25B] to-[#C6A15B] hover:from-[#E5C866] hover:to-[#D4AF37] disabled:opacity-75 text-[#09291F] font-bold text-xs uppercase tracking-[0.1em] px-6 py-3.5 rounded-xl border border-[#F2DA82]/70 shadow-lg shadow-[#D4AF37]/20 transition-all duration-200 hover:-translate-y-0.5 active:scale-[0.98] inline-flex items-center justify-center gap-2.5 cursor-pointer min-h-[46px]"
                >
                  {downloadingPdf ? (
                    <Loader2 className="w-4 h-4 animate-spin text-[#09291F]" />
                  ) : (
                    <Download className="w-4 h-4 text-[#09291F]" />
                  )}
                  <span>
                    {downloadingPdf
                      ? 'Generating Official PDF…'
                      : isHA
                      ? 'Sauke Kundin Tarihi (PDF)'
                      : isRTL
                      ? 'تحميل السيرة الرسمية (PDF)'
                      : 'Download Official Press Bio (PDF)'}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => navigateTo('legislative')}
                  className="bg-[#14533D] hover:bg-[#1B6A4E] text-white font-bold text-xs uppercase tracking-[0.1em] px-6 py-3.5 rounded-xl border border-[#C6A15B]/60 hover:border-[#D4AF37] shadow-md transition-all duration-200 hover:-translate-y-0.5 inline-flex items-center justify-center gap-2.5 cursor-pointer min-h-[46px]"
                >
                  <Scale className="w-4 h-4 text-[#D4AF37]" />
                  <span>
                    {isHA
                      ? 'Kudurorin Majalisa'
                      : isRTL
                      ? 'السجل التشريعي'
                      : 'Legislative Record'}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => navigateTo('projects')}
                  className="bg-[#FAF9F5] hover:bg-white text-[#09291F] font-bold text-xs uppercase tracking-[0.1em] px-5 py-3.5 rounded-xl border border-white/80 hover:border-[#D4AF37] shadow-md transition-all duration-200 hover:-translate-y-0.5 inline-flex items-center justify-center gap-2 cursor-pointer min-h-[46px]"
                >
                  <Building2 className="w-4 h-4 text-[#103C2E]" />
                  <span>
                    {isHA
                      ? 'Ayyukan Gundumomi'
                      : isRTL
                      ? 'إنجازات الدائرة'
                      : 'Constituency Projects'}
                  </span>
                </button>
              </div>
            </div>

            {/* Right Museum Portrait Frame */}
            <div className="lg:col-span-5 flex flex-col justify-center">
              <figure className="relative bg-[#061B14] border-2 border-[#C6A15B] rounded-2xl p-3 sm:p-4 shadow-2xl shadow-black/60">
                <div className="relative aspect-[4/5] w-full overflow-hidden rounded-xl bg-[#0A261E] border border-white/10">
                  <img
                    src="/portrait_danmaje_yabo_1792063283391.jpg"
                    alt="Official portrait of Hon. Umar Yusuf, Danmajen Yabo"
                    className="w-full h-full object-cover object-top"
                  />
                  {/* Subtle corner insignia overlay */}
                  <div className="absolute top-3 left-3 bg-[#061B14]/85 backdrop-blur-md px-2.5 py-1 rounded-md border border-[#C6A15B]/50 flex items-center gap-1.5">
                    <OfficialCrest size="sm" />
                    <span className="text-[10px] font-['JetBrains_Mono'] uppercase tracking-widest text-[#D4AF37]">
                      10th NASS
                    </span>
                  </div>
                </div>

                <figcaption className="pt-3.5 pb-1 px-1 flex items-center justify-between gap-3 border-t border-[#C6A15B]/30 mt-3">
                  <div>
                    <p className="font-serif text-sm sm:text-base text-white font-semibold leading-tight">
                      Hon. Umar Yusuf
                    </p>
                    <p className="text-[11px] font-['JetBrains_Mono'] text-[#D4AF37] mt-0.5">
                      Danmajen Yabo
                    </p>
                  </div>
                  <span className="text-[11px] font-['JetBrains_Mono'] uppercase tracking-[0.14em] text-[#D4AF37] font-bold text-right">
                    {isHA ? 'Hoto na Hukumomi' : isRTL ? 'صورة برلمانية رسمية' : 'Official State Portrait'}
                  </span>
                </figcaption>
              </figure>
            </div>
          </div>
        </div>
      </section>

      {/* =====================================================================
          2. KEY STEWARDSHIP METRICS LEDGER
      ===================================================================== */}
      <section className="bg-white border-b border-stone-200">
        <div className="max-w-6xl mx-auto px-5 sm:px-8 lg:px-10 py-6 sm:py-8">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-6 divide-y sm:divide-y-0 sm:divide-x divide-stone-200 text-center">
            <div className="pt-3 sm:pt-0">
              <span className="text-3xl sm:text-4xl font-extrabold font-['Manrope'] text-[#103C2E] tabular-nums block">
                10th
              </span>
              <span className="text-xs sm:text-sm font-extrabold uppercase tracking-wider text-stone-900 mt-1 block">
                National Assembly
              </span>
              <p className="text-xs text-stone-900 font-bold mt-0.5">House of Representatives</p>
            </div>

            <div className="pt-3 sm:pt-0 sm:px-4">
              <span className="text-3xl sm:text-4xl font-extrabold font-['Manrope'] text-[#103C2E] tabular-nums block">
                20
              </span>
              <span className="text-xs sm:text-sm font-extrabold uppercase tracking-wider text-stone-900 mt-1 block">
                Official Wards
              </span>
              <p className="text-xs text-stone-900 font-bold mt-0.5">10 Yabo &amp; 10 Shagari</p>
            </div>

            <div className="pt-3 sm:pt-0 sm:px-4">
              <span className="text-3xl sm:text-4xl font-extrabold font-['Manrope'] text-[#103C2E] tabular-nums block">
                260+
              </span>
              <span className="text-xs sm:text-sm font-extrabold uppercase tracking-wider text-stone-900 mt-1 block">
                Infrastructure Interventions
              </span>
              <p className="text-xs text-stone-900 font-bold mt-0.5">Solar water, labs &amp; roads</p>
            </div>

            <div className="pt-3 sm:pt-0 sm:pl-4">
              <span className="text-3xl sm:text-4xl font-extrabold font-['Manrope'] text-[#103C2E] tabular-nums block">
                100%
              </span>
              <span className="text-xs sm:text-sm font-extrabold uppercase tracking-wider text-stone-900 mt-1 block">
                Grassroots Coverage
              </span>
              <p className="text-xs text-stone-900 font-bold mt-0.5">Continuous citizen access</p>
            </div>
          </div>
        </div>
      </section>

      {/* =====================================================================
          3. ARCHIVAL CREDENTIALS RECORD & PARLIAMENTARY CREED
      ===================================================================== */}
      <section className="bg-[#FAF8F3] border-b border-stone-200/90 py-10 sm:py-14">
        <div className="max-w-6xl mx-auto px-5 sm:px-8 lg:px-10 grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-14 items-start">
          {/* Hairline-Ruled Key Facts */}
          <div className="lg:col-span-7 bg-white rounded-2xl p-6 sm:p-8 shadow-sm border border-stone-200">
            <div className="flex items-center justify-between border-b border-stone-200 pb-3 mb-4">
              <h2 className="text-xs font-['JetBrains_Mono'] uppercase tracking-[0.18em] text-[#8C6D2B] font-bold">
                {isHA
                  ? 'Bayanin Hukumomi na Majalisa'
                  : isRTL
                  ? 'بطاقة السجل البرلماني والبيانات الرسمية'
                  : 'Official Parliamentary Record Summary'}
              </h2>
              <span className="text-[11px] font-['JetBrains_Mono'] font-bold text-emerald-950 bg-emerald-100 border border-emerald-300 px-2 py-0.5 rounded">
                INEC / NASS VERIFIED
              </span>
            </div>
            <dl className="divide-y divide-stone-100">
              {facts.map((fact) => (
                <div
                  key={fact.label}
                  className="py-3 grid grid-cols-1 sm:grid-cols-12 gap-1 sm:gap-4 items-baseline"
                >
                  <dt className="sm:col-span-5 text-xs sm:text-sm uppercase tracking-[0.08em] text-stone-900 font-extrabold">
                    {fact.label}
                  </dt>
                  <dd
                    className={`sm:col-span-7 text-sm sm:text-[15px] text-[#09291F] font-bold ${
                      fact.mono ? "font-['JetBrains_Mono'] tabular-nums text-[13px]" : ''
                    }`}
                  >
                    {fact.value}
                  </dd>
                </div>
              ))}
            </dl>
          </div>

          {/* Parliamentary Creed Quote */}
          <div className="lg:col-span-5">
            <div className="bg-white rounded-2xl p-6 sm:p-8 shadow-sm border border-stone-200 border-t-4 border-t-[#C6A15B] space-y-5">
              <div className="w-10 h-10 rounded-xl bg-[#09291F] text-[#D4AF37] flex items-center justify-center">
                <Scale className="w-5 h-5" />
              </div>
              <blockquote className="space-y-4">
                <p className="font-serif italic text-lg sm:text-xl text-[#09291F] leading-[1.65]">
                  {isHA
                    ? '“Wakilci amana ce mai girma a gaban Allah da al’umma. Babban aikinmu a kowace rana shi ne inganta rayuwar manoma, samar da ruwan sha mai tsafta, gyara makarantu, da tabbatar da gaskiya da rikon amana a kowace gunduma.”'
                    : isRTL
                    ? '«التمثيل البرلماني أمانة مقدسة ومسؤولية تاريخية أمام الله والشعب. إن غايتنا اليومية هي خدمة الفلاحين في حقولهم، وتوفير المياه النقية للأسر، وبناء بيئة تعليمية تليق بأبنائنا، وإبقاء أبوابنا مفتوحة لكل صاحب حاجة.»'
                    : '“Parliamentary representation is a sacred constitutional trust. Every bill drafted, every oversight inspection, and every grassroots water intervention must directly leave our farmers more resilient, our classrooms stronger, and our communities safer.”'}
                </p>
                <footer className="pt-3 border-t border-stone-200 flex items-center justify-between text-xs font-['JetBrains_Mono']">
                  <span className="font-extrabold text-[#8C6D2B]">— Hon. Umar Yusuf</span>
                  <span className="font-bold text-[#103C2E]">Danmajen Yabo</span>
                </footer>
              </blockquote>
            </div>
          </div>
        </div>
      </section>

      {/* =====================================================================
          4. UNDERLINE CHAPTER NAVIGATION
      ===================================================================== */}
      <nav
        aria-label="Biography chapters"
        className="sticky top-0 z-20 bg-white/95 backdrop-blur-md border-y border-stone-200 shadow-xs"
      >
        <div className="max-w-6xl mx-auto px-5 sm:px-8 lg:px-10 overflow-x-auto no-scrollbar">
          <div className="flex items-center gap-6 sm:gap-8 min-w-max">
            {chapters.map((ch) => {
              const active = activeSection === ch.id;
              return (
                <button
                  key={ch.id}
                  type="button"
                  onClick={() => setActiveSection(ch.id)}
                  className={`py-4 text-xs font-semibold uppercase tracking-[0.1em] whitespace-nowrap shrink-0 border-b-2 transition cursor-pointer flex items-baseline gap-2 ${
                    active
                      ? 'border-[#09291F] text-[#09291F] font-bold'
                      : 'border-transparent text-stone-700 font-semibold hover:text-[#09291F]'
                  }`}
                >
                  <span
                    className={`font-['JetBrains_Mono'] text-[10px] tabular-nums font-bold ${
                      active ? 'text-[#8C6D2B]' : 'text-stone-600'
                    }`}
                  >
                    {ch.code}
                  </span>
                  <span>{ch.label}</span>
                </button>
              );
            })}
          </div>
        </div>
      </nav>

      {/* =====================================================================
          5. LONG-FORM BIOGRAPHICAL CHAPTERS
      ===================================================================== */}
      <div className="max-w-6xl mx-auto px-5 sm:px-8 lg:px-10 py-10 sm:py-14 space-y-12 sm:space-y-16">
        {/* Chapter 01: Profile & Roots */}
        {showSection('profile') && (
          <section className="bg-white rounded-2xl p-6 sm:p-10 shadow-sm border border-stone-200 grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12">
            <div className="lg:col-span-4 space-y-2">
              <span className="font-['JetBrains_Mono'] text-xs text-[#C6A15B] font-bold tracking-[0.2em] block">
                CHAPTER 01
              </span>
              <h2 className="font-serif text-2xl sm:text-3xl font-semibold text-[#09291F] leading-tight">
                {isHA ? 'Tarihin Rayuwa & Asali' : isRTL ? 'النشأة والتراث الاجتماعي' : 'Early Life & Heritage'}
              </h2>
              <p className="text-xs sm:text-sm text-[#09291F] font-bold font-['JetBrains_Mono']">
                Yabo District · Sokoto State
              </p>
            </div>
            <div className="lg:col-span-8 space-y-5 text-[15px] sm:text-[16px] leading-[1.85] text-stone-900 font-medium">
              <p>
                {isHA
                  ? 'An haifi Hon. Umar Yusuf Yabo a garin Yabo, daya daga cikin tsofaffin garuruwan tarihi da al’adu a Jihar Sakkwato. Tun yana karami ya tashi a cikin dabi’un tawali’u, rikon gaskiya, kiyaye amana, da son al’umma da suka shahara a tarihin Daular Sakkwato.'
                  : isRTL
                  ? 'وُلد سعادة النائب عمر يوسف يابو في مدينة يابو التاريخية بولاية سوكوتو، ونشأ في بيئة اجتماعية أصيلة ترتكز على تعاليم النزاهة والانضباط وخدمة المجتمع المتجذرة في الإرث الحضاري لسلطنة سوكوتو.'
                  : 'Hon. Umar Yusuf was born and raised in Yabo, an ancient cultural hub and agrarian citadel in Sokoto State. His upbringing was deeply nurtured in the enduring ethical foundations of the Sokoto Caliphate—steeped in principles of personal humility, uncompromising integrity, and generous service to the community.'}
              </p>
              <p>
                {isHA
                  ? 'Kasantuwarsa mutum mai sauraron kowa da fahimtar halin rayuwar talaka, ya jima yana aiki kafada-da-kafada da manoma, matasa, da kungiyoyin mata domin magance matsalolin karkara kafin ma ya shiga harkokin siyasa na gaba-gadi.'
                  : isRTL
                  ? 'وقبل دخوله المعترك السياسي العام، أسس علاقات وثيقة مع مختلف أطياف المجتمع الريفي، مشاركاً المزارعين والشباب والتعاونيات النسائية همومهم اليومية وساعياً بجهد ذاتي لتلبية احتياجاتهم.'
                  : 'Long before holding elective mandate, he established an exemplary record of quiet community stewardship—frequently visiting farming settlements, listening to elders, and supporting youth education across both Yabo and Shagari Local Government Areas.'}
              </p>
            </div>
          </section>
        )}

        {/* Chapter 02: Academic Credentials */}
        {showSection('education') && (
          <section className="bg-white rounded-2xl p-6 sm:p-10 shadow-sm border border-stone-200 grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12">
            <div className="lg:col-span-4 space-y-2">
              <span className="font-['JetBrains_Mono'] text-xs text-[#C6A15B] font-bold tracking-[0.2em] block">
                CHAPTER 02
              </span>
              <h2 className="font-serif text-2xl sm:text-3xl font-semibold text-[#09291F] leading-tight">
                {isHA ? 'Ilimi & Kwarewa' : isRTL ? 'المسار الأكاديمي والتأهيل' : 'Academic Credentials'}
              </h2>
              <p className="text-xs sm:text-sm text-[#09291F] font-bold font-['JetBrains_Mono']">
                Foundations · Higher Studies · Parliamentary Training
              </p>
            </div>
            <div className="lg:col-span-8 divide-y divide-stone-200">
              {educationRecords.map((item) => (
                <div key={item.degree} className="py-5 first:pt-0 last:pb-0 space-y-2">
                  <div className="flex flex-col sm:flex-row sm:items-baseline justify-between gap-1">
                    <h3 className="font-serif text-lg font-bold text-[#09291F]">
                      {item.degree}
                    </h3>
                    <span className="text-xs font-['JetBrains_Mono'] text-[#09291F] font-bold uppercase tracking-wider bg-emerald-50 border border-emerald-200 px-2.5 py-0.5 rounded">
                      {item.period}
                    </span>
                  </div>
                  <p className="text-sm font-bold text-emerald-950">
                    {item.institution}
                  </p>
                  <p className="text-sm sm:text-[15px] text-stone-900 font-semibold leading-relaxed">
                    {item.description}
                  </p>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* Visual Interlude: Sokoto Agrarian Landscape */}
        {activeSection === 'all' && (
          <div className="relative rounded-2xl overflow-hidden shadow-xl border border-stone-200 min-h-[320px] sm:min-h-[400px] flex items-end">
            <img
              src={constituencyLandscapeImg}
              alt="Yabo and Shagari Agrarian Landscape"
              className="absolute inset-0 w-full h-full object-cover"
            />
            <div className="absolute inset-0 bg-gradient-to-t from-[#061B14]/95 via-[#061B14]/50 to-transparent" />
            <div className="relative z-10 p-6 sm:p-10 max-w-3xl space-y-2 text-white">
              <span className="text-[11px] font-['JetBrains_Mono'] uppercase tracking-[0.2em] text-[#D4AF37]">
                Agricultural Heartland of Yabo &amp; Shagari
              </span>
              <p className="font-serif italic text-xl sm:text-2xl text-stone-100 leading-snug">
                “Our soils are fertile, our farmers are industrious, and our shared destiny is woven into the earth. True leadership must serve the soil and the people who till it.”
              </p>
              <p className="text-xs font-['JetBrains_Mono'] text-emerald-300 pt-1">
                — Hon. Umar Yusuf (Danmajen Yabo)
              </p>
            </div>
          </div>
        )}

        {/* Chapter 03: Chieftaincy & Service */}
        {showSection('heritage') && (
          <section className="bg-white rounded-2xl p-6 sm:p-10 shadow-sm border border-stone-200 grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12">
            <div className="lg:col-span-4 space-y-2">
              <span className="font-['JetBrains_Mono'] text-xs text-[#C6A15B] font-bold tracking-[0.2em] block">
                CHAPTER 03
              </span>
              <h2 className="font-serif text-2xl sm:text-3xl font-semibold text-[#09291F] leading-tight">
                {isHA ? 'Sarauta & Hidimar Al’umma' : isRTL ? 'اللقب التقليدي والعمل الإنساني' : 'Traditional Title & Philanthropy'}
              </h2>
              <p className="text-xs sm:text-sm text-[#09291F] font-bold font-['JetBrains_Mono']">
                Danmajen Yabo · Generational Impact
              </p>
            </div>
            <div className="lg:col-span-8 space-y-5 text-[15px] sm:text-[16px] leading-[1.85] text-stone-900 font-medium">
              <div className="bg-[#FAF8F3] p-5 rounded-xl border border-stone-200 space-y-2">
                <div className="flex items-center gap-2 text-[#09291F]">
                  <Award className="w-5 h-5 text-[#C6A15B]" />
                  <h3 className="font-serif text-lg font-bold">
                    Conferment of Danmajen Yabo
                  </h3>
                </div>
                <p className="text-sm sm:text-[15px] text-stone-900 font-semibold leading-relaxed">
                  {isHA
                    ? 'Ganin kyakkyawan tsayuwarsa wajen tallafawa al’umma, dattawan Masarautar Yabo sun karrama shi da babbar sarautar gargajiya ta Danmajen Yabo. Wannan sarauta ta kara tabbatar da shi a matsayin mai kare mutunci da daukakar mazabarsa.'
                    : isRTL
                    ? 'تقديراً لمسيرته الإنسانية الصادقة، منحه شيوخ وأعيان إمارة يابو اللقب التقليدي الرفيع «دانماجن يابو». يجسد هذا اللقب واجب الحماية والرعاية والتمثيل الأصيل لكرامة ومصالح أهل المنطقة.'
                    : 'In recognition of consistent grassroots philanthropy and unwavering dedication to the people, the traditional authorities and council of elders of Yabo conferred upon him the esteemed royal title of Danmajen Yabo. This traditional honor affirms his position as a trusted mediator, civic patron, and vanguard of communal heritage.'}
                </p>
              </div>
              <p>
                {isHA
                  ? 'Ayyukansa na jin-kai sun hada da biyan kudaden makaranta ga dalibai marasa galihu, tallafawa marayu da zawarawa, gina masallatai da cibiyoyin koyar da addini, da kuma shiga tsakani domin warware sabanin cikin gida cikin lumana.'
                  : isRTL
                  ? 'وتشمل مبادراته المجتمعية المستمرة دعم صناديق التعليم للطلاب الأيتام، وتوفير المساعدات الغذائية للأسر المعوزة، وصيانة المراكز التعليمية والدينية، وتعزيز السلم الأهلي.'
                  : 'His philanthropic footprint encompasses continuous scholarship trusts for indigent secondary and university undergraduates, emergency relief interventions for flood-impacted families, and extensive civic cohesion initiatives uniting both Yabo and Shagari communities.'}
              </p>
            </div>
          </section>
        )}

        {/* Chapter 04: Legislative Docket & Committees */}
        {showSection('legislative') && (
          <section className="bg-white rounded-2xl p-6 sm:p-10 shadow-sm border border-stone-200 space-y-8">
            <div className="border-b border-stone-200 pb-5">
              <span className="font-['JetBrains_Mono'] text-xs text-[#C6A15B] font-bold tracking-[0.2em] block">
                CHAPTER 04
              </span>
              <h2 className="font-serif text-2xl sm:text-3xl font-semibold text-[#09291F] mt-1">
                {isHA ? 'Ayyukan Majalisa & Kwamitoci' : isRTL ? 'النشاط البرلماني واللجان النيابية' : 'Parliamentary Mandate, Bills & Committees'}
              </h2>
              <p className="text-sm text-stone-900 font-semibold mt-1 max-w-2xl">
                Active legislative representation in the 10th House of Representatives of Nigeria, focusing on rural economic stability, water access, and agricultural industrialization.
              </p>
            </div>

            {/* Standing Committees Grid */}
            <div className="space-y-4">
              <h3 className="text-xs font-['JetBrains_Mono'] uppercase tracking-[0.16em] text-[#8C6D2B] font-bold">
                Standing House Committees
              </h3>
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
                {committeesList.map((com) => (
                  <div
                    key={com.num}
                    className="bg-[#FAF8F3] p-5 rounded-xl border border-stone-200 flex flex-col justify-between space-y-3"
                  >
                    <div>
                      <div className="flex items-center justify-between text-xs font-['JetBrains_Mono'] text-[#8C6D2B] font-bold mb-1.5">
                        <span>{com.num}</span>
                        <span className="text-[#09291F] font-extrabold uppercase">{com.role}</span>
                      </div>
                      <h4 className="font-serif text-base font-bold text-[#09291F] leading-snug">
                        {com.name}
                      </h4>
                    </div>
                    <p className="text-xs sm:text-[13px] text-stone-900 font-semibold leading-relaxed border-t border-stone-200/90 pt-2.5">
                      {com.impact}
                    </p>
                  </div>
                ))}
              </div>
            </div>

            {/* Flagship Bills & Motions */}
            <div className="space-y-4 pt-4 border-t border-stone-200">
              <h3 className="text-xs font-['JetBrains_Mono'] uppercase tracking-[0.16em] text-[#8C6D2B] font-bold">
                Flagship Bills &amp; Urgent Motions Sponsored
              </h3>
              <div className="space-y-3">
                {motionsAndBills.map((item) => (
                  <div
                    key={item.code}
                    className="bg-[#FAF8F3] p-4 sm:p-5 rounded-xl border border-stone-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div className="space-y-1">
                      <div className="flex items-center gap-2">
                        <span className="px-2 py-0.5 rounded-md bg-[#09291F] text-[#D4AF37] font-['JetBrains_Mono'] text-[11px] font-bold">
                          {item.code}
                        </span>
                        <span className="text-xs text-stone-800 font-bold">
                          {item.type}
                        </span>
                      </div>
                      <h4 className="font-serif text-base font-semibold text-[#09291F]">
                        {item.title}
                      </h4>
                    </div>
                    <span className="inline-flex items-center gap-1.5 text-xs font-['JetBrains_Mono'] text-emerald-950 font-bold bg-emerald-100 border border-emerald-300 px-3 py-1 rounded-md shrink-0 self-start sm:self-center">
                      <CheckCircle className="w-3.5 h-3.5 text-emerald-600" />
                      <span>{item.status}</span>
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </section>
        )}

        {/* Visual Interlude: National Assembly Chamber */}
        {activeSection === 'all' && (
          <div className="relative rounded-2xl overflow-hidden shadow-xl border border-stone-200 min-h-[320px] sm:min-h-[380px] flex items-end">
            <img
              src="/national_assembly_chamber_1792063300782.jpg"
              alt="Chamber of the House of Representatives of Nigeria"
              className="absolute inset-0 w-full h-full object-cover"
            />
            <div className="absolute inset-0 bg-gradient-to-t from-[#061B14]/95 via-[#061B14]/60 to-transparent" />
            <div className="relative z-10 p-6 sm:p-10 max-w-3xl space-y-2 text-white">
              <span className="text-[11px] font-['JetBrains_Mono'] uppercase tracking-[0.2em] text-[#D4AF37]">
                National Assembly of Nigeria · Three Arms Zone, Abuja
              </span>
              <h3 className="font-serif text-2xl sm:text-3xl text-white font-medium leading-tight">
                “Constituency service is not rhetoric; it is measured in the water flowing from taps, the harvest from the fields, and the dignity in every household.”
              </h3>
            </div>
          </div>
        )}

        {/* Chapter 05: 20 Wards Coverage */}
        {showSection('stewardship') && (
          <section className="bg-white rounded-2xl p-6 sm:p-10 shadow-sm border border-stone-200 space-y-8">
            <div className="border-b border-stone-200 pb-5">
              <span className="font-['JetBrains_Mono'] text-xs text-[#C6A15B] font-bold tracking-[0.2em] block">
                CHAPTER 05
              </span>
              <h2 className="font-serif text-2xl sm:text-3xl font-semibold text-[#09291F] mt-1">
                {isHA ? 'Ayyuka a Gundumomi 20' : isRTL ? 'التغطية الميدانية الشاملة عبر 20 دائرة' : 'Complete 20-Ward Constituency Stewardship'}
              </h2>
              <p className="text-sm text-stone-900 font-semibold mt-1">
                Yabo/Shagari Federal Constituency comprises exactly 20 official wards—10 in Yabo LGA and 10 in Shagari LGA. Every ward is covered by direct interventions.
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
              {/* Yabo Wards Column */}
              <div className="bg-[#FAF8F3] p-5 sm:p-6 rounded-xl border border-stone-200 space-y-4">
                <div className="flex items-center justify-between border-b border-stone-300 pb-2.5">
                  <div>
                    <h3 className="font-serif text-lg font-bold text-[#09291F]">
                      Yabo Local Government Area
                    </h3>
                    <p className="text-xs text-stone-900 font-bold">10 Official INEC Wards</p>
                  </div>
                  <span className="font-['JetBrains_Mono'] text-xs font-extrabold text-[#09291F] bg-white px-2.5 py-1 rounded-md border border-stone-300 shadow-xs">
                    10 WARDS
                  </span>
                </div>
                <ol className="divide-y divide-stone-200 text-sm">
                  {YABO_OFFICIAL_WARDS.map((ward, idx) => (
                    <li key={ward} className="py-2.5 flex items-center justify-between">
                      <div className="flex items-center gap-3">
                        <span className="font-['JetBrains_Mono'] text-xs text-[#09291F] font-bold w-5">
                          {String(idx + 1).padStart(2, '0')}
                        </span>
                        <span className="font-bold text-[#09291F] text-sm sm:text-base">{ward}</span>
                      </div>
                      <span className="text-xs font-['JetBrains_Mono'] text-emerald-950 font-bold bg-emerald-100 border border-emerald-300 px-2.5 py-0.5 rounded">
                        Active
                      </span>
                    </li>
                  ))}
                </ol>
              </div>

              {/* Shagari Wards Column */}
              <div className="bg-[#FAF8F3] p-5 sm:p-6 rounded-xl border border-stone-200 space-y-4">
                <div className="flex items-center justify-between border-b border-stone-300 pb-2.5">
                  <div>
                    <h3 className="font-serif text-lg font-bold text-[#09291F]">
                      Shagari Local Government Area
                    </h3>
                    <p className="text-xs text-stone-900 font-bold">10 Official INEC Wards</p>
                  </div>
                  <span className="font-['JetBrains_Mono'] text-xs font-extrabold text-[#09291F] bg-white px-2.5 py-1 rounded-md border border-stone-300 shadow-xs">
                    10 WARDS
                  </span>
                </div>
                <ol className="divide-y divide-stone-200 text-sm">
                  {SHAGARI_OFFICIAL_WARDS.map((ward, idx) => (
                    <li key={ward} className="py-2.5 flex items-center justify-between">
                      <div className="flex items-center gap-3">
                        <span className="font-['JetBrains_Mono'] text-xs text-[#09291F] font-bold w-5">
                          {String(idx + 1).padStart(2, '0')}
                        </span>
                        <span className="font-bold text-[#09291F] text-sm sm:text-base">{ward}</span>
                      </div>
                      <span className="text-xs font-['JetBrains_Mono'] text-emerald-950 font-bold bg-emerald-100 border border-emerald-300 px-2.5 py-0.5 rounded">
                        Active
                      </span>
                    </li>
                  ))}
                </ol>
              </div>
            </div>

            <div className="pt-2 flex flex-wrap items-center gap-4">
              <button
                type="button"
                onClick={() => navigateTo('projects')}
                className="bg-[#09291F] hover:bg-[#103C2E] text-white text-xs font-bold uppercase tracking-wider px-6 py-3 rounded-xl transition inline-flex items-center gap-2 cursor-pointer shadow-sm"
              >
                <span>View Delivered Projects in All 20 Wards</span>
                <ArrowRight className="w-4 h-4 text-[#D4AF37]" />
              </button>
            </div>
          </section>
        )}

        {/* Chapter 06: Five-Pillar Mandate */}
        {showSection('mandate') && (
          <section className="bg-white rounded-2xl p-6 sm:p-10 shadow-sm border border-stone-200 space-y-8">
            <div className="border-b border-stone-200 pb-5">
              <span className="font-['JetBrains_Mono'] text-xs text-[#C6A15B] font-bold tracking-[0.2em] block">
                CHAPTER 06
              </span>
              <h2 className="font-serif text-2xl sm:text-3xl font-semibold text-[#09291F] mt-1">
                {isHA ? 'Turakun Manufa Biyar' : isRTL ? 'الركائز الإستراتيجية الخمس' : 'Five Strategic Pillars of Legislative Service'}
              </h2>
              <p className="text-sm text-stone-900 font-semibold mt-1">
                The governing doctrine guiding Hon. Umar Yusuf’s mandate across Yabo and Shagari.
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
              {pillars.map((pillar) => {
                const IconComponent = pillar.icon;
                return (
                  <div
                    key={pillar.roman}
                    className="bg-[#FAF8F3] p-6 rounded-xl border border-stone-200 flex flex-col justify-between space-y-4"
                  >
                    <div className="space-y-3">
                      <div className="flex items-center justify-between">
                        <span className="w-9 h-9 rounded-lg bg-[#09291F] text-[#D4AF37] flex items-center justify-center">
                          <IconComponent className="w-4 h-4" />
                        </span>
                        <span className="font-serif text-lg font-bold text-[#8C6D2B]">
                          Pillar {pillar.roman}
                        </span>
                      </div>
                      <h3 className="font-serif text-lg font-bold text-[#09291F]">
                        {pillar.title}
                      </h3>
                      <p className="text-sm sm:text-[15px] text-stone-900 font-semibold leading-relaxed">
                        {pillar.summary}
                      </p>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        )}

        {/* Chapter 07: Constituency Desks & Liaison Offices */}
        {showSection('contact') && (
          <section className="bg-white rounded-2xl p-6 sm:p-10 shadow-sm border border-stone-200 space-y-8">
            <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-stone-200 pb-5">
              <div>
                <span className="font-['JetBrains_Mono'] text-xs text-[#C6A15B] font-bold tracking-[0.2em] block">
                  CHAPTER 07
                </span>
                <h2 className="font-serif text-2xl sm:text-3xl font-semibold text-[#09291F] mt-1">
                  {isHA ? 'Ofisoshin Tuntuba na Hukumomi' : isRTL ? 'مكاتب الاتصال والمتابعة الرسمية' : 'Constituency Liaison Desks & Secretariats'}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => navigateTo('contact')}
                className="bg-[#09291F] hover:bg-[#103C2E] text-white text-xs font-bold uppercase tracking-wider px-5 py-2.5 rounded-xl transition inline-flex items-center gap-2 cursor-pointer shadow-sm self-start sm:self-auto"
              >
                <Mail className="w-4 h-4 text-[#D4AF37]" />
                <span>Submit Citizen Petition / Request</span>
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
              <div className="bg-[#FAF8F3] p-6 rounded-xl border border-stone-200 space-y-2.5">
                <div className="flex items-center gap-2 text-[#09291F]">
                  <Building2 className="w-5 h-5 text-[#C6A15B]" />
                  <h3 className="font-serif text-base font-bold">National Assembly Secretariat</h3>
                </div>
                <p className="text-sm text-stone-900 font-semibold leading-relaxed">
                  House of Representatives Complex, Three Arms Zone, Abuja, FCT.
                </p>
                <p className="text-xs font-['JetBrains_Mono'] text-emerald-950 font-bold pt-2 border-t border-stone-300">
                  Wednesdays · 11:00 AM – 3:00 PM WAT
                </p>
              </div>

              <div className="bg-[#FAF8F3] p-6 rounded-xl border border-stone-200 space-y-2.5">
                <div className="flex items-center gap-2 text-[#09291F]">
                  <MapPin className="w-5 h-5 text-[#C6A15B]" />
                  <h3 className="font-serif text-base font-bold">Yabo Liaison Secretariat</h3>
                </div>
                <p className="text-sm text-stone-900 font-semibold leading-relaxed">
                  Yabo Central Secretariat, Opposite Yabo LGA Headquarters, Sokoto State.
                </p>
                <p className="text-xs font-['JetBrains_Mono'] text-emerald-950 font-bold pt-2 border-t border-stone-300">
                  Mon &amp; Thu · 9:00 AM – 4:00 PM WAT
                </p>
              </div>

              <div className="bg-[#FAF8F3] p-6 rounded-xl border border-stone-200 space-y-2.5">
                <div className="flex items-center gap-2 text-[#09291F]">
                  <MapPin className="w-5 h-5 text-[#C6A15B]" />
                  <h3 className="font-serif text-base font-bold">Shagari Liaison Desk</h3>
                </div>
                <p className="text-sm text-stone-900 font-semibold leading-relaxed">
                  Shagari Town Central Liaison Office, Shagari LGA, Sokoto State.
                </p>
                <p className="text-xs font-['JetBrains_Mono'] text-emerald-950 font-bold pt-2 border-t border-stone-300">
                  Tue &amp; Fri · 9:00 AM – 4:00 PM WAT
                </p>
              </div>
            </div>
          </section>
        )}
      </div>
    </div>
  );
};
