import { existsSync } from "node:fs";
import {
  CURRICULUM_DATA,
  MAP_LOCATIONS,
  LEVELS_SYSTEM,
  APP_SETTINGS,
} from "../src/data/curriculumData.js";
export const legacyArchive = {
  curriculum: CURRICULUM_DATA,
  locations: MAP_LOCATIONS,
  levels: LEVELS_SYSTEM,
  settings: APP_SETTINGS,
};
const questions = (items, prefix, indexKey = "correctIndex") =>
  (items || [])
    .filter(
      (q) =>
        Array.isArray(q.options) &&
        Number.isInteger(q[indexKey]) &&
        q.options[q[indexKey]] !== undefined,
    )
    .map((q, i) => ({
      id: `${prefix}-${i + 1}`,
      type: "choice",
      prompt: q.question,
      options: q.options,
      answer: q.options[q[indexKey]],
      hint: q.hint || "راجع معلومات الموقع ثم حاول مرة أخرى.",
      explanation: "إجابة من بيانات النسخة القديمة، وتحتاج مراجعة المعلم.",
    }));
const MEDIA_BINDINGS = {
  gold: {
    video: "/lesson-media/lesson1_gold_mine.webm",
    image: "/lesson-media/lesson1_sukari.jpg",
  },
  "gold-sukari": {
    video: "/lesson-media/lesson1_gold_mine.webm",
    image: "/lesson-media/lesson1_sukari.jpg",
  },
  oil: { video: "/lesson-media/lesson1_oil_gas.webm" },
  gas: { video: "/lesson-media/lesson1_oil_gas.webm" },
  solar: { video: "/lesson-media/lesson1_solar_station.webm" },
  wind: { video: "/lesson-media/lesson1_wind_farm.webm" },
  phosphate: { image: "/lesson-media/lesson1_phosphate.jpg" },
  "new-administrative-capital": {
    image: "/lesson-media/lesson3_new_capital.jpg",
  },
  "toshka-kheir": { image: "/lesson-media/lesson3_toshka.jpg" },
};
export function legacyAssetAvailable(path) {
  try {
    return (
      typeof path === "string" &&
      path.startsWith("/") &&
      !path.startsWith("//") &&
      !decodeURIComponent(path).split("/").includes("..") &&
      existsSync(new URL(`../public${path}`, import.meta.url))
    );
  } catch {
    return false;
  }
}
// A teacher may drop the file in any common format under the expected name,
// e.g. lesson1_gold_mine.mp4 instead of .webm, or lesson3_toshka.png.
const MEDIA_EXTENSIONS = {
  image: [".jpg", ".jpeg", ".png", ".webp"],
  video: [".webm", ".mp4"],
};
function firstAvailable(path, kind) {
  if (!path) return null;
  const base = path.replace(/\.[a-z0-9]+$/i, "");
  return [path, ...MEDIA_EXTENSIONS[kind].map((ext) => base + ext)].find(
    legacyAssetAvailable,
  ) || null;
}
export function legacyResourceMedia(id) {
  const candidates = MEDIA_BINDINGS[id] || {};
  return {
    image: firstAvailable(candidates.image, "image"),
    video: firstAvailable(candidates.video, "video"),
  };
}
export function legacyContent(id) {
  const lesson = CURRICULUM_DATA.lessons.find((l) => l.id === id);
  if (!lesson) return null;
  const locations = Object.values(MAP_LOCATIONS)
    .flat()
    .filter((l) => l.lesson === id);
  const media = (lesson.media || []).map((m) => ({
    ...m,
    originalType: m.type,
    type: /\.(jpg|jpeg|png|gif|webp|jfif|svg)$/i.test(m.path || "")
      ? "image"
      : m.type,
    available: legacyAssetAvailable(m.path),
  }));
  const content = {
    id,
    title: lesson.title,
    intro: lesson.details,
    summary: lesson.summary,
    objectives: lesson.objectives || [],
    concepts: (lesson.vocabulary || []).map((v) => ({
      term: v.term,
      definition: v.meaning,
    })),
    reviewRequired: true,
    completionXp: 0,
    sources: [
      {
        id: `legacy-${id}`,
        title: "بيانات المشروع السابق — لم تعتمد بعد",
        text: [lesson.details, ...(lesson.keyPoints || [])].join("\n"),
        approved: false,
      },
    ],
    resources: locations.map((l) => ({
      id: l.id,
      label: l.name,
      kind:
        l.category === "water"
          ? "water"
          : l.category === "projects"
            ? "project"
            : "mineral",
      color: l.category === "water" ? "#0786bb" : "#21835e",
      description: l.characterDialog?.explanation || l.simpleInfo?.what || "",
      importance: l.characterDialog?.importance || l.simpleInfo?.why || "",
      locations: [{ id: l.id, name: l.name, lat: l.lat, lng: l.lng }],
      media: legacyResourceMedia(l.id),
      legacyDetails: {
        governorate: l.governorate,
        description: l.simpleInfo,
        dialog: l.characterDialog,
      },
    })),
    questions: [
      ...questions(lesson.practiceQuestions, `${id}-practice`),
      ...locations.flatMap((l) =>
        questions(l.quiz, `${id}-${l.id}`, "correct").map((q) => ({
          ...q,
          resourceId: l.id,
        })),
      ),
    ],
    legacyExtras: {
      keyPoints: lesson.keyPoints || [],
      examples: lesson.examples || [],
      realLife: lesson.realLife || "",
      funFacts: lesson.funFacts || [],
      secrets: lesson.secrets || [],
      media,
    },
  };
  if (id === "lesson-2") {
    content.resources.push(
      ...[
        ["mediterranean-sea", "البحر المتوسط", 32, 29, "#18aaff"],
        ["red-sea", "البحر الأحمر", 26, 35, "#1bceba"],
      ].map(([key, label, lat, lng, color]) => ({
        id: key,
        label,
        kind: "water",
        color,
        description: `${label} مسطح مائي مالح على ساحل مصر.`,
        importance:
          "يمكن الاستفادة من مياه البحر بعد التحلية؛ لا تُشرب مباشرة.",
        locations: [{ id: key, name: label, lat, lng }],
        media: { image: null, video: null },
        locationNote:
          "موضع إرشادي للمسطح المائي، وليست نقطة منشأة أو مصدر مياه عذبة.",
      })),
    );
    content.sources.push({
      id: "sea-water-teaching-draft",
      title: "إضافة توضيحية للمسطحات البحرية — تحتاج مراجعة المعلم",
      text: "البحر المتوسط والبحر الأحمر مصدران لمياه مالحة؛ تحتاج مياه البحر إلى التحلية قبل استخدامها للشرب.",
      approved: false,
    });
  }
  if (id === "lesson-3") {
    // Energy, fish-farming and farming projects from the textbook map of
    // national projects. Benban and Zafarana reuse the lesson-1 coordinates;
    // the others are approximate positions traced from that map.
    const approx = "موضع تقريبي مرسوم عن خريطة الكتاب، يحتاج مراجعة المعلم.";
    content.resources.push(
      {
        id: "benban-solar",
        label: "الطاقة الشمسية — بنبان",
        kind: "project",
        iconFamily: "solar-energy",
        description:
          "محطة بنبان في محافظة أسوان تستخدم أشعة الشمس لتوليد الكهرباء.",
        importance:
          "تساعد الطاقة الشمسية في توليد الكهرباء وتقليل الاعتماد على الوقود الذي قد ينفد.",
        locations: [{ id: "benban-solar", name: "بنبان", lat: 24.48, lng: 32.73 }],
        media: legacyResourceMedia("solar"),
      },
      {
        id: "wind-farms",
        label: "طاقة الرياح",
        kind: "project",
        iconFamily: "wind-energy",
        description:
          "تحرك الرياح ريش التوربينات لتوليد الكهرباء. من مشروعاتها الزعفرانة وجبل الزيت على ساحل البحر الأحمر.",
        importance: "توفر كهرباء من مصدر متجدد وتقلل الحاجة إلى حرق الوقود.",
        locations: [
          { id: "wind-zafarana-3", name: "الزعفرانة", lat: 29.08, lng: 32.63 },
          { id: "wind-gabal-elzeit", name: "جبل الزيت", lat: 27.85, lng: 33.45 },
        ],
        media: { image: null, video: null },
        locationNote: "جبل الزيت: " + approx,
      },
      {
        id: "birket-ghalioun",
        label: "الاستزراع السمكي — بركة غليون",
        kind: "project",
        iconFamily: "fish-farming",
        description:
          "مشروع بركة غليون للاستزراع السمكي في محافظة كفر الشيخ، قرب ساحل البحر المتوسط.",
        importance: "يزيد إنتاج مصر من الأسماك ويوفر غذاءً غنيًا بالبروتين.",
        locations: [
          { id: "birket-ghalioun", name: "بركة غليون", lat: 31.52, lng: 30.9 },
        ],
        media: { image: null, video: null },
        locationNote: approx,
      },
      {
        id: "east-owainat",
        label: "شرق العوينات",
        kind: "project",
        iconFamily: "agriculture",
        description:
          "مشروع زراعي كبير في جنوب الصحراء الغربية يعتمد على المياه الجوفية.",
        importance: "يزيد المساحة المزروعة وإنتاج المحاصيل مثل القمح.",
        locations: [
          { id: "east-owainat", name: "شرق العوينات", lat: 22.5731, lng: 28.5231 },
        ],
        media: { image: null, video: null },
        locationNote: approx,
      },
    );
    content.sources.push({
      id: "national-projects-map-draft",
      title: "خريطة المشروعات القومية في الكتاب — إضافة توضيحية تحتاج مراجعة المعلم",
      text: "بنبان للطاقة الشمسية في أسوان. الزعفرانة وجبل الزيت لطاقة الرياح. بركة غليون للاستزراع السمكي. شرق العوينات والدلتا الجديدة مشروعات زراعية كبرى. القطار السريع يربط العلمين الجديدة بالعين السخنة والغردقة وأبو سمبل.",
      approved: false,
    });
  }
  if (id !== "lesson-1") {
    const choices = content.concepts.map((c) => c.definition);
    const mapOptions = content.resources.slice(0, 6).map((r) => ({
      id: r.locations[0].id,
      label: r.label,
      lat: r.locations[0].lat,
      lng: r.locations[0].lng,
    }));
    content.questions.push(
      {
        id: `${id}-activity-concepts`,
        type: "match",
        prompt: "صل كل مفهوم بمعناه.",
        options: [],
        pairs: content.concepts.map((c, i) => ({
          id: `c${i}`,
          label: c.term,
          choices,
        })),
        answer: Object.fromEntries(
          content.concepts.map((c, i) => [`c${i}`, c.definition]),
        ),
        hint: "اقرأ المفاهيم في أعلى الدرس، ثم اختر معنى كل مفهوم.",
        explanation:
          "مطابقة مستمدة من مفردات النسخة القديمة وتحتاج مراجعة المعلم.",
      },
      {
        id: `${id}-activity-map`,
        type: "map",
        prompt: `حدد موقع ${mapOptions[0].label} على الخريطة.`,
        options: mapOptions,
        answer: mapOptions[0].id,
        hint: "راجع الموقع المضاء ومعلوماته على الخريطة.",
        explanation:
          "الموقع من إحداثيات النسخة القديمة التقريبية؛ النشاط يحتاج مراجعة تعليمية.",
      },
    );
  }
  return content;
}
