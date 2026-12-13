import { z } from "zod";

export const editProfileFormSchema = z.object({
  firstName: z.string().trim().min(1, "First name is required"),
  lastName: z.string().trim().min(1, "Last name is required"),
  phone: z
    .string()
    .trim()
    .max(32, "Phone number is too long")
    .regex(/^[+\d\s().-]*$/, "Phone number contains invalid characters"),
});

export type EditProfileFormValues = z.infer<typeof editProfileFormSchema>;
