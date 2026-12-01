import Joi from 'joi';
import bcrypt from 'bcryptjs';
import { Instructor } from '../models/Instructor.js';

// Fields that are safe to show to anyone. Secrets (password, apiKey,
// privateEmail, privatePhone) are never returned by these endpoints.
const PUBLIC_FIELDS = 'name department role';

// Used to equalise timing when the username does not exist, so the response
// time does not reveal which usernames are valid.
const DUMMY_HASH = bcrypt.hashSync('not-a-real-password', 10);

function publicProfile(doc) {
  return {
    id: doc._id.toString(),
    name: doc.name,
    username: doc.username,
    department: doc.department,
    role: doc.role
  };
}

function escapeRegex(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// Joi only accepts plain strings, so objects such as {"$ne": null} or
// {"$regex": "^S"} are rejected before they ever reach MongoDB.
const loginSchema = Joi.object({
  username: Joi.string().trim().min(1).max(64).required(),
  password: Joi.string().min(1).max(128).required()
});

const searchSchema = Joi.object({
  name: Joi.string().trim().max(100),
  department: Joi.string().trim().max(50),
  role: Joi.string().valid('instructor', 'superadmin')
}).options({ stripUnknown: true });

// POST /api/instructors/login
export async function loginInstructor(req, res, next) {
  try {
    const { value, error } = loginSchema.validate(req.body);
    if (error) return res.status(400).json({ message: 'username and password must be non-empty strings' });

    // Look up by username only; the password is checked with bcrypt, never
    // used inside the query.
    const instructor = await Instructor.findOne({ username: value.username }).select('+password');
    const ok = await bcrypt.compare(value.password, instructor ? instructor.password : DUMMY_HASH);

    if (!instructor || !ok) {
      return res.status(401).json({ message: 'Invalid credentials' });
    }
    return res.json({ instructor: publicProfile(instructor) });
  } catch (err) {
    next(err);
  }
}

// GET /api/instructors
export async function getDirectory(req, res, next) {
  try {
    const instructors = await Instructor.find()
      .select(PUBLIC_FIELDS)
      .sort({ name: 1 })
      .lean();
    res.json({ instructors });
  } catch (err) {
    next(err);
  }
}

// GET /api/instructors/search?name=&department=&role=
export async function searchInstructors(req, res, next) {
  try {
    // Only plain string values are considered; anything else (objects left
    // over from operator injection, arrays from repeated params) is ignored.
    const stringParams = Object.fromEntries(
      Object.entries(req.query).filter(([, v]) => typeof v === 'string')
    );
    const { value, error } = searchSchema.validate(stringParams);
    if (error) return res.status(400).json({ message: error.message });

    // Build the filter ourselves from whitelisted, validated strings.
    const filter = {};
    if (value.name) filter.name = { $regex: escapeRegex(value.name), $options: 'i' };
    if (value.department) filter.department = value.department;
    if (value.role) filter.role = value.role;

    const instructors = await Instructor.find(filter)
      .select(PUBLIC_FIELDS)
      .sort({ name: 1 })
      .limit(50)
      .lean();
    res.json({ count: instructors.length, instructors });
  } catch (err) {
    next(err);
  }
}
